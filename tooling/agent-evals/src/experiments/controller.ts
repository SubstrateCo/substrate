import type { TrialGrade } from "./grade.ts";
import { ExperimentStore, localOwner, type Claim } from "./store.ts";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export type TrialWorker = (input: {
  kind: "tools" | "evolution";
  scenario: string;
  model: string;
  seed: number;
  amnesia: boolean;
  out: string;
}) => Promise<TrialGrade>;

export async function runExperiment(input: {
  store: ExperimentStore;
  label: string;
  fingerprint: string;
  currentFingerprint?: () => Promise<string>;
  outputRoot: string;
  worker: TrialWorker;
  cleanupInterruptedTrial: (out: string) => Promise<void>;
  signal?: AbortSignal;
  onCheckpoint?: (claim: Claim) => void;
}) {
  const { store, label } = input;
  const experiment = store.get(label);
  if (experiment.fingerprint !== input.fingerprint)
    throw new Error(
      "Source fingerprint changed. Resume from the original source, or use a new label.",
    );
  store.reclaim(label);
  const owner = localOwner();
  const timer = setInterval(() => store.heartbeat(owner), 10_000);
  timer.unref();
  let sourceChanged = false;
  async function verifySource() {
    if (input.currentFingerprint && (await input.currentFingerprint()) !== experiment.fingerprint)
      sourceChanged = true;
    if (sourceChanged)
      throw new Error(
        "Source changed during execution. Restore the original source before resuming.",
      );
  }
  async function work() {
    while (!sourceChanged && !input.signal?.aborted) {
      const claim = store.claim(label, owner, input.outputRoot);
      if (!claim) return;
      try {
        for (const previous of claim.previousAttempts) {
          // A crash can happen after the SQL claim but before its empty directory is made.
          await mkdir(previous.out, { recursive: true });
          await input.cleanupInterruptedTrial(previous.out);
          store.cleaned(previous.attemptId);
        }
        await mkdir(dirname(claim.out), { recursive: true });
        await mkdir(claim.out);
        await verifySource();
        const result = await input.worker({
          kind: experiment.config.kind,
          scenario: claim.scenario,
          model: claim.model,
          seed: claim.seed,
          amnesia: experiment.config.amnesia,
          out: claim.out,
        });
        await verifySource();
        store.checkpoint(claim, result);
      } catch (error) {
        store.infraFailure(claim, error instanceof Error ? error.message : String(error));
      }
      input.onCheckpoint?.(claim);
    }
  }
  try {
    // Drain every in-flight worker before returning, even if a checkpoint callback fails.
    const workers = await Promise.allSettled(
      Array.from({ length: experiment.config.concurrency }, () => work()),
    );
    const failed = workers.find((entry) => entry.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    return store.status(label);
  } finally {
    clearInterval(timer);
  }
}
