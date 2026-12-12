import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessRunStatus,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { compareVersions, type AgentDetection } from "../acp/detect/detect.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { closeFailures, nativeCall, runLifecycle } from "../native.ts";
import { launch, stopProcess } from "../process/process.ts";
import { resolveUpdate } from "./catalog.ts";
import { runUpdateCommand } from "./command.ts";
import { Cause, Effect, Exit, Fiber } from "effect";
import { randomUUID } from "node:crypto";

const { outputMaxCharacters, readMaxCharacters, jobTimeoutMs } = runtimeLimits.install;

interface Job {
  id: string;
  harness: HarnessKind;
  action: HarnessInstallAction;
  status: HarnessRunStatus;
  output: string;
  dropped: number;
  version?: string;
  error?: string;
  task?: Fiber.Fiber<void>;
}

export interface InstallOptions {
  cwd: string;
  searchPath(): Promise<string>;
  /** Forgets the cached PATH, so detection sees folders the update added. */
  resetSearchPath(): void;
  inspect(harness: HarnessKind): Promise<AgentDetection>;
  latest?(harness: HarnessKind): Promise<string | undefined>;
  onComplete?(harness: HarnessKind): void;
  /** Stop read-only discovery peers before the updater replaces their executable. */
  beforeStart?(harness: HarnessKind): Promise<void>;
  /** True while sessions of the harness are open: its CLI must not change under them. */
  isBusy(harness: HarnessKind): boolean;
  /** Test seams. */
  launch?: typeof launch;
  stop?: typeof stopProcess;
  timeoutMs?: number;
}

/**
 * Updates of harness CLIs, one at a time per harness. A job runs the CLI's own update command
 * without input, keeps its output, and verifies a usable version against the known target
 * or, without one, the version before the update.
 */
export function createInstalls(options: InstallOptions) {
  const jobs = new Map<HarnessKind, Job>();
  const starting = new Map<HarnessKind, Promise<HarnessInstallState>>();
  let disposed = false;
  const start = options.launch ?? launch;
  const stop = options.stop ?? stopProcess;

  function state(job: Job, cursor = 0): HarnessInstallState {
    const end = job.dropped + job.output.length;
    const from = Math.min(Math.max(cursor, job.dropped), end);
    const output = job.output.slice(from - job.dropped, from - job.dropped + readMaxCharacters);
    const result: HarnessInstallState = {
      jobId: job.id,
      harness: job.harness,
      action: job.action,
      status: job.status,
      output,
      cursor: from + output.length,
      hasMore: from + output.length < end,
      outputTruncated: job.dropped > 0,
    };
    if (job.version) result.version = job.version;
    if (job.error) result.error = job.error;
    return result;
  }

  function append(job: Job, text: string) {
    job.output += text;
    const excess = job.output.length - outputMaxCharacters;
    if (excess > 0) {
      job.output = job.output.slice(excess);
      job.dropped += excess;
    }
  }

  function finish(
    job: Job,
    status: HarnessRunStatus,
    detail?: { error?: string; version?: string },
  ) {
    if (job.status !== "running") return;
    job.status = status;
    if (detail?.error) job.error = detail.error;
    if (detail?.version) job.version = detail.version;
    options.onComplete?.(job.harness);
  }

  const execute = Effect.fn("harness.update")(function* (
    job: Job,
    command: ReturnType<typeof resolveUpdate>,
    path: string,
    before: string,
    target: string | undefined,
  ) {
    const code = yield* runUpdateCommand({
      command,
      path,
      cwd: options.cwd,
      append: (text) => append(job, text),
      launch: start,
      stop,
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => options.resetSearchPath())));
    if (code !== 0)
      return {
        error: `The ${job.action} command exited with code ${code}.`,
      };
    const detection = yield* Effect.tryPromise({
      try: () => options.inspect(job.harness),
      catch: (cause) =>
        new HarnessError("process-spawn", "Cannot verify the updated harness.", { cause }),
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));
    if (!detection?.launch)
      return {
        error: `The ${job.action} command finished, but Substrate still cannot use it: ${
          detection?.reason ?? "detection failed."
        } If the CLI is installed, restart Substrate.`,
      };
    const version = detection.cli.version;
    if (target && compareVersions(version, target) < 0)
      return {
        version,
        error: `The update command finished, but Substrate detects ${job.harness} ${version} instead of ${target} or newer.`,
      };
    if ((!target || compareVersions(before, target) < 0) && compareVersions(version, before) <= 0)
      return {
        version,
        error: `The update command finished, but Substrate still detects ${job.harness} ${version}. Check the output and which installation is on PATH.`,
      };
    return { version };
  });

  const begin = Effect.fn("harness.install")(function* (
    harness: HarnessKind,
    action: HarnessInstallAction,
  ) {
    if (options.isBusy(harness))
      throw new HarnessError(
        "harness-busy",
        "Sessions of this harness are open. Finish or close them, then try again.",
      );
    const path = yield* nativeCall(() => options.searchPath());
    const detection = yield* nativeCall(() => options.inspect(harness));
    if (!detection.cli)
      throw new HarnessError(
        "unsupported-capability",
        `Substrate cannot ${action} this harness on this device.`,
      );
    const target = options.latest
      ? yield* nativeCall(() => options.latest!(harness)).pipe(
          Effect.catch(() => Effect.succeed(undefined)),
        )
      : undefined;
    if (options.beforeStart) yield* nativeCall(() => options.beforeStart!(harness));
    if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
    const command = resolveUpdate(harness, detection.cli.command);
    const job: Job = {
      id: randomUUID(),
      harness,
      action,
      status: "running",
      output: `> ${command.display}\n`,
      dropped: 0,
    };
    jobs.set(harness, job);
    const program = execute(job, command, path, detection.cli.version, target).pipe(
      Effect.timeoutOrElse({
        duration: options.timeoutMs ?? jobTimeoutMs,
        orElse: () =>
          Effect.fail(new HarnessError("process-timeout", "The update command timed out.")),
      }),
    );
    job.task = yield* program.pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit))
            return finish(job, exit.value.error ? "failed" : "succeeded", exit.value);
          if (Cause.hasInterruptsOnly(exit.cause)) return finish(job, "cancelled");
          const cause = Cause.squash(exit.cause);
          finish(job, "failed", {
            error: cause instanceof Error ? cause.message : "The update command failed.",
          });
        }),
      ),
      Effect.ignore,
      Effect.asVoid,
      Effect.forkDetach({ startImmediately: true }),
    );
    return state(job);
  });

  async function cancel(job: Job) {
    if (job.status !== "running") return;
    if (job.task) await Effect.runPromise(Fiber.interrupt(job.task));
  }

  function find(jobId: string) {
    for (const job of jobs.values()) if (job.id === jobId) return job;
    throw new HarnessError("unknown-request", "That install is not known.");
  }

  return {
    async start(input: {
      harness: HarnessKind;
      action: HarnessInstallAction;
    }): Promise<HarnessInstallState> {
      const running = jobs.get(input.harness);
      if (running?.status === "running") return state(running);
      const pending = starting.get(input.harness);
      if (pending) return pending;
      const started = runLifecycle(begin(input.harness, input.action)).finally(() =>
        starting.delete(input.harness),
      );
      starting.set(input.harness, started);
      return started;
    },
    read(input: { jobId: string; cursor: number }): HarnessInstallState {
      return state(find(input.jobId), input.cursor);
    },
    async cancel(input: { jobId: string }) {
      await cancel(find(input.jobId));
    },
    /** True while an install or update of the harness runs. */
    running(harness: HarnessKind) {
      return jobs.get(harness)?.status === "running" || starting.has(harness);
    },
    async dispose() {
      disposed = true;
      await Effect.runPromise(
        Effect.gen(function* () {
          yield* closeFailures([...starting.values()].map((pending) => () => pending));
          yield* closeFailures([...jobs.values()].map((job) => () => cancel(job)));
        }),
      );
    },
  };
}

export type Installs = ReturnType<typeof createInstalls>;
