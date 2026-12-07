import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessRunStatus,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { stripAnsi } from "../acp/auth/terminal-login.ts";
import type { AgentDetection } from "../acp/detect/detect.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { launch, stopProcess, type NativeProcess } from "../process/process.ts";
import { resolveUpdate } from "./catalog.ts";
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
  child?: NativeProcess;
  cancelled: boolean;
}

export interface InstallOptions {
  cwd: string;
  searchPath(): Promise<string>;
  /** Forgets the cached PATH, so detection sees folders the update added. */
  resetSearchPath(): void;
  inspect(harness: HarnessKind): Promise<AgentDetection>;
  /** True while sessions of the harness are open: its CLI must not change under them. */
  isBusy(harness: HarnessKind): boolean;
  /** Test seams. */
  launch?: typeof launch;
  stop?: typeof stopProcess;
  timeoutMs?: number;
}

/**
 * Updates of harness CLIs, one at a time per harness. A job runs the CLI's own update command
 * without input, keeps its output, and ends succeeded only when Substrate can detect a usable CLI
 * afterwards.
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
    job.child = undefined;
    if (detail?.error) job.error = detail.error;
    if (detail?.version) job.version = detail.version;
  }

  async function settle(job: Job, code: number | null) {
    if (job.cancelled) return finish(job, "cancelled");
    if (code !== 0)
      return finish(job, "failed", {
        error: `The ${job.action} command exited with code ${code}.`,
      });
    options.resetSearchPath();
    const detection = await options.inspect(job.harness).catch(() => undefined);
    if (detection?.launch) return finish(job, "succeeded", { version: detection.cli.version });
    finish(job, "failed", {
      error: `The ${job.action} command finished, but Substrate still cannot use it: ${
        detection?.reason ?? "detection failed."
      } If the CLI is installed, restart Substrate.`,
    });
  }

  async function begin(harness: HarnessKind, action: HarnessInstallAction) {
    if (options.isBusy(harness))
      throw new HarnessError(
        "harness-busy",
        "Sessions of this harness are open. Finish or close them, then try again.",
      );
    const path = await options.searchPath();
    const detection = await options.inspect(harness);
    if (!detection.cli)
      throw new HarnessError(
        "unsupported-capability",
        `Substrate cannot ${action} this harness on this device.`,
      );
    // dispose() may run while detection is pending; no command starts after it.
    if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
    const command = resolveUpdate(harness, detection.cli.command);
    const job: Job = {
      id: randomUUID(),
      harness,
      action,
      status: "running",
      output: `> ${command.display}\n`,
      dropped: 0,
      cancelled: false,
    };
    let child: NativeProcess;
    try {
      child = start(command.command, command.args, options.cwd, { PATH: path, ...command.env });
    } catch (cause) {
      throw new HarnessError("process-spawn", `Cannot start the ${action} command.`, { cause });
    }
    job.child = child;
    jobs.set(harness, job);
    const decoders = [new TextDecoder(), new TextDecoder()];
    const forward = (index: number) => (chunk: Buffer) => {
      const text = stripAnsi(decoders[index]!.decode(chunk, { stream: true }));
      if (text) append(job, text);
    };
    child.stdout.on("data", forward(0));
    child.stderr.on("data", forward(1));
    // The vendor commands run without input; a closed pipe after exit must not crash the worker.
    child.stdin.on("error", () => {});
    child.stdin.end();
    const timer = setTimeout(() => {
      job.cancelled = true;
      append(job, "\nTimed out.\n");
      void stop(child);
    }, options.timeoutMs ?? jobTimeoutMs);
    timer.unref();
    child.once("error", () => {
      clearTimeout(timer);
      finish(job, "failed", { error: `Cannot start the ${action} command.` });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      void settle(job, code);
    });
    return state(job);
  }

  async function cancel(job: Job) {
    if (job.status !== "running") return;
    job.cancelled = true;
    if (job.child) await stop(job.child);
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
      const started = begin(input.harness, input.action).finally(() =>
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
      await Promise.allSettled(starting.values());
      await Promise.allSettled([...jobs.values()].map(cancel));
    },
  };
}

export type Installs = ReturnType<typeof createInstalls>;
