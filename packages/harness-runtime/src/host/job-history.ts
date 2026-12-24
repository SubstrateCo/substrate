import type { HarnessInstallState, HarnessSignInState } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";

export type JobSnapshot = HarnessInstallState | HarnessSignInState;

/** A snapshot holds the entire retained window. Its cursor is the absolute end. */
export function readJob(job: HarnessInstallState, cursor: number): HarnessInstallState;
export function readJob(job: HarnessSignInState, cursor: number): HarnessSignInState;
export function readJob(job: JobSnapshot, cursor: number): JobSnapshot {
  const { readMaxCharacters } = "jobId" in job ? runtimeLimits.install : runtimeLimits.auth;
  const dropped = job.cursor - job.output.length;
  const start = Math.min(Math.max(cursor, dropped), job.cursor);
  const output = job.output.slice(start - dropped, start - dropped + readMaxCharacters);
  const next = start + output.length;
  return "jobId" in job
    ? { ...job, output, cursor: next, hasMore: next < job.cursor }
    : { ...job, output, cursor: next };
}

/** One reachable job per kind and harness, scoped to the owning account. */
export function createJobHistory() {
  const latest = new Map<string, JobSnapshot>();
  const running = new Set<string>();
  function id(job: JobSnapshot) {
    return "jobId" in job ? job.jobId : job.loginId;
  }
  return {
    change(job: JobSnapshot) {
      const key = `${job.harness}:${"jobId" in job ? "install" : "login"}`;
      if (job.status === "running") {
        running.add(id(job));
        latest.set(key, job);
      } else {
        running.delete(id(job));
        const current = latest.get(key);
        if (current && id(current) === id(job)) latest.set(key, job);
      }
    },
    busy: () => running.size > 0,
    read(input: { loginId: string; cursor: number } | { jobId: string; cursor: number }) {
      for (const job of latest.values()) {
        if (job.status === "running") continue;
        if ("jobId" in job) {
          if ("jobId" in input && input.jobId === job.jobId) return readJob(job, input.cursor);
        } else if ("loginId" in input && input.loginId === job.loginId)
          return readJob(job, input.cursor);
      }
    },
    clear() {
      latest.clear();
      running.clear();
    },
  };
}
