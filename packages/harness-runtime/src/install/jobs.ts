import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessRunStatus,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { compareVersions, type AgentDetection } from "../acp/detect/detect.ts";
import { HarnessError } from "../errors.ts";
import { readJob } from "../host/job-history.ts";
import { runtimeLimits } from "../limits.ts";
import { closeFailures, type Lifecycle } from "../native.ts";
import { launch, stopProcess } from "../process/process.ts";
import { resolveUpdate } from "./catalog.ts";
import { runUpdateCommand } from "./command.ts";
import { Cause, Effect, Exit, Fiber, Scope } from "effect";
import { randomUUID } from "node:crypto";

const { outputMaxCharacters, jobTimeoutMs } = runtimeLimits.install;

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
  searchPath(): Lifecycle<string>;
  /** Forgets the cached PATH, so detection sees folders the update added. */
  resetSearchPath(): void;
  inspect(harness: HarnessKind): Lifecycle<AgentDetection>;
  latest?(harness: HarnessKind): Lifecycle<string | undefined>;
  onComplete?(harness: HarnessKind): void;
  onJobChange?(job: HarnessInstallState): void;
  /** Stop read-only discovery peers before the updater replaces their executable. */
  beforeStart?(harness: HarnessKind): Lifecycle<void>;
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
  const starting = new Map<HarnessKind, Lifecycle<HarnessInstallState>>();
  let disposed = false;
  const scope = Scope.makeUnsafe();
  const start = options.launch ?? launch;
  const stop = options.stop ?? stopProcess;

  function snapshot(job: Job): HarnessInstallState {
    const result: HarnessInstallState = {
      jobId: job.id,
      harness: job.harness,
      action: job.action,
      status: job.status,
      output: job.output,
      cursor: job.dropped + job.output.length,
      hasMore: false,
      outputTruncated: job.dropped > 0,
    };
    if (job.version) result.version = job.version;
    if (job.error) result.error = job.error;
    return result;
  }

  function state(job: Job, cursor = 0) {
    return readJob(snapshot(job), cursor);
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
    // Keep terminal notifications within the harnessInstallStateSchema error limit.
    if (detail?.error) job.error = detail.error.slice(0, 2000);
    if (detail?.version) job.version = detail.version;
    options.onJobChange?.(snapshot(job));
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
    const detection = yield* options
      .inspect(job.harness)
      .pipe(Effect.catch(() => Effect.succeed(undefined)));
    if (!detection?.launch)
      return {
        error: `The ${job.action} command finished, but Substrate still cannot use it: ${
          detection?.reason ?? "detection failed."
        } If the CLI is installed, restart Substrate.`,
      };
    const version = detection.cli.version;
    if (target && compareVersions(before, target) > 0 && compareVersions(version, target) !== 0)
      return {
        version,
        error: `The update command finished, but Substrate detects ${job.harness} ${version} instead of ${target}.`,
      };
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
      return yield* Effect.fail(
        new HarnessError(
          "harness-busy",
          "Sessions of this harness are open. Finish or close them, then try again.",
        ),
      );
    const path = yield* options.searchPath();
    const detection = yield* options.inspect(harness);
    if (!detection.cli)
      return yield* Effect.fail(
        new HarnessError(
          "unsupported-capability",
          `Substrate cannot ${action} this harness on this device.`,
        ),
      );
    const target = options.latest
      ? yield* options.latest(harness).pipe(Effect.catch(() => Effect.succeed(undefined)))
      : undefined;
    if (options.beforeStart) yield* options.beforeStart(harness);
    if (disposed)
      return yield* Effect.fail(new HarnessError("disposed", "Harness host is disposed."));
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
    options.onJobChange?.(snapshot(job));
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
      Effect.forkIn(scope, { startImmediately: true }),
    );
    return state(job);
  });

  const unknownInstallError = () =>
    new HarnessError("unknown-request", "That install is not known.");

  function lookup(jobId: string) {
    for (const job of jobs.values()) if (job.id === jobId) return job;
    return undefined;
  }

  function find(jobId: string) {
    const job = lookup(jobId);
    if (!job) throw unknownInstallError();
    return job;
  }

  return {
    start: Effect.fnUntraced(function* (input: {
      harness: HarnessKind;
      action: HarnessInstallAction;
    }) {
      const running = jobs.get(input.harness);
      if (running?.status === "running") return state(running);
      const pending = starting.get(input.harness);
      if (pending) return yield* pending;
      const started = yield* Effect.cached(
        begin(input.harness, input.action).pipe(
          Effect.ensuring(Effect.sync(() => starting.delete(input.harness))),
        ),
      );
      starting.set(input.harness, started);
      return yield* started;
    }),
    read(input: { jobId: string; cursor: number }): HarnessInstallState {
      return state(find(input.jobId), input.cursor);
    },
    cancel: Effect.fnUntraced(function* (input: { jobId: string }) {
      const job = lookup(input.jobId);
      if (!job) return yield* Effect.fail(unknownInstallError());
      if (job.status === "running" && job.task) yield* Fiber.interrupt(job.task);
    }),
    /** True while an install or update of the harness runs. */
    running(harness: HarnessKind) {
      return jobs.get(harness)?.status === "running" || starting.has(harness);
    },
    dispose: Effect.fnUntraced(function* () {
      disposed = true;
      yield* closeFailures([...starting.values()]);
      yield* Scope.close(scope, Exit.void);
    }),
  };
}

export type Installs = ReturnType<typeof createInstalls>;
