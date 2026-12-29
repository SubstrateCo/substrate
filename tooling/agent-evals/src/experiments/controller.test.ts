import { runExperiment, type TrialWorker } from "./controller.ts";
import { planTrials, type ExperimentConfig } from "./plan.ts";
import { sourceFingerprint } from "./source.ts";
import { ExperimentStore } from "./store.ts";
import { fakeGrade } from "./test-support.ts";
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(overrides: Partial<ExperimentConfig> = {}, label = "fixture") {
  const directory = await mkdtemp(join(tmpdir(), "experiment-test-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "ledger.sqlite");
  const store = new ExperimentStore(path);
  cleanups.push(async () => store.close());
  const config: ExperimentConfig = {
    kind: "tools",
    scenarios: ["one", "two", "three"],
    models: ["sonnet"],
    repeat: 1,
    seed: 7,
    amnesia: false,
    concurrency: 2,
    maxTrials: 20,
    ...overrides,
  };
  store.create(label, "source", config);
  const run = (worker: TrialWorker, options: Partial<Parameters<typeof runExperiment>[0]> = {}) =>
    runExperiment({
      store,
      label,
      fingerprint: "source",
      outputRoot: join(directory, "artifacts"),
      worker,
      cleanupInterruptedTrial: async () => {},
      ...options,
    });
  return { store, config, directory, path, run };
}

test("experiment plans cap work before allocation and pair seeds across models", async () => {
  const f = await fixture({ models: ["sonnet", "sol"], repeat: 2 });
  const trials = planTrials(f.config);
  expect(trials.filter((trial) => trial.scenario === "one")).toEqual([
    { scenario: "one", model: "sonnet", repeatIndex: 0, seed: 7 },
    { scenario: "one", model: "sonnet", repeatIndex: 1, seed: 7 },
    { scenario: "one", model: "sol", repeatIndex: 0, seed: 7 },
    { scenario: "one", model: "sol", repeatIndex: 1, seed: 7 },
  ]);
  expect(() => f.store.create("oversized", "source", { ...f.config, repeat: 100_000_000 })).toThrow(
    "Plan has 600000000 trials",
  );
  expect(() => f.store.get("oversized")).toThrow("Unknown experiment");
  expect(() => planTrials({ ...f.config, concurrency: 17 })).toThrow("Concurrency");
  expect(() => planTrials({ ...f.config, seed: 2 ** 32 })).toThrow("Seeds");
});

test("experiment checkpoints retain failed grades and resume retries only infrastructure failures", async () => {
  const f = await fixture();
  const first: string[] = [];
  await f.run(async ({ scenario, out }) => {
    first.push(scenario);
    expect(resolve(out)).toBe(out);
    expect(await readdir(out)).toEqual([]);
    if (scenario === "two") throw new Error("Docker unavailable");
    return fakeGrade(scenario, scenario !== "one");
  });
  expect(first.toSorted()).toEqual(["one", "three", "two"]);
  expect(f.store.status("fixture").counts).toEqual({
    pending: 0,
    running: 0,
    completed: 2,
    infra_failed: 1,
  });
  const retried: string[] = [];
  const cleaned: string[] = [];
  await f.run(
    async ({ scenario }) => {
      retried.push(scenario);
      expect(cleaned).toHaveLength(1);
      return fakeGrade(scenario);
    },
    {
      cleanupInterruptedTrial: async (out) => {
        cleaned.push(out);
      },
    },
  );
  expect(retried).toEqual(["two"]);
  expect(f.store.results("fixture", { scenario: "one" })).toEqual([
    expect.objectContaining({
      success: false,
      seed: 7,
      repeatIndex: 0,
      harness: "claude",
      modelId: "sonnet",
      record: expect.objectContaining({
        turns: [
          expect.objectContaining({
            usage: expect.objectContaining({ inputTokens: 12, outputTokens: 3 }),
          }),
        ],
      }),
    }),
  ]);
  expect(f.store.results("fixture", { scenario: "two" })).toEqual([
    expect.objectContaining({ success: true }),
  ]);
  expect(f.store.attempts("fixture")).toHaveLength(4);
  expect(f.store.status("fixture").counts).toEqual({
    pending: 0,
    running: 0,
    completed: 3,
    infra_failed: 0,
  });
});

test("experiment concurrent controllers enforce the global work budget without duplicate grades", async () => {
  const f = await fixture({ scenarios: ["a", "b", "c", "d"], concurrency: 2 });
  const second = new ExperimentStore(f.path);
  cleanups.push(async () => second.close());
  let active = 0;
  let peak = 0;
  const seen: string[] = [];
  const gates: (() => void)[] = [];
  let started!: () => void;
  const ready = new Promise<void>((resolveReady) => {
    started = resolveReady;
  });
  const worker: TrialWorker = async ({ scenario }) => {
    seen.push(scenario);
    active++;
    peak = Math.max(peak, active);
    if (seen.length <= 2) {
      await new Promise<void>((release) => {
        gates.push(release);
        if (gates.length === 2) started();
      });
    }
    active--;
    return fakeGrade(scenario);
  };
  const firstRun = f.run(worker);
  await ready;
  const competing = await f.run(worker, { store: second });
  expect(competing.counts.running).toBe(2);
  expect(seen.toSorted()).toEqual(["a", "b"]);
  for (const release of gates) release();
  await firstRun;
  expect(peak).toBe(2);
  expect(seen.toSorted()).toEqual(["a", "b", "c", "d"]);
  expect(second.results("fixture")).toHaveLength(4);
  expect(second.attempts("fixture")).toHaveLength(4);
});

test("experiment restart reclaims a crashed controller and preserves its earlier failed grade", async () => {
  const f = await fixture({ scenarios: ["saved", "crash"], concurrency: 1 }, "restart");
  const child = Bun.spawn(
    [
      process.execPath,
      resolve(import.meta.dirname, "crash-worker.fixture.ts"),
      f.path,
      join(f.directory, "artifacts"),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [exit, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  expect({ exit, stderr }).toEqual({ exit: 17, stderr: "" });
  expect(f.store.status("restart").counts).toEqual({
    pending: 0,
    running: 1,
    completed: 1,
    infra_failed: 0,
  });
  const retried: string[] = [];
  const cleaned: string[] = [];
  await f.run(
    async ({ scenario }) => {
      retried.push(scenario);
      expect(cleaned).toHaveLength(1);
      return fakeGrade(scenario);
    },
    {
      cleanupInterruptedTrial: async (out) => {
        cleaned.push(out);
      },
    },
  );
  expect(retried).toEqual(["crash"]);
  expect(f.store.results("restart", { scenario: "saved" })).toEqual([
    expect.objectContaining({ success: false }),
  ]);
  expect(f.store.attempts("restart")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        state: "infra_failed",
        error: "Controller exited before checkpoint.",
      }),
    ]),
  );
  expect(f.store.status("restart").counts.completed).toBe(2);
});

test("experiment cleanup is exclusive and must finish before a retry can start", async () => {
  const f = await fixture({ scenarios: ["one"], concurrency: 1 });
  let oldOut = "";
  await f.run(async ({ out }) => {
    oldOut = out;
    throw new Error("interrupted");
  });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  const ready = new Promise<void>((resolveReady) => {
    started = resolveReady;
  });
  let cleaned = false;
  let workerCalls = 0;
  const retry = f.run(
    async ({ scenario }) => {
      expect(cleaned).toBe(true);
      workerCalls++;
      return fakeGrade(scenario);
    },
    {
      cleanupInterruptedTrial: async (out) => {
        expect(out).toBe(oldOut);
        started();
        await gate;
        cleaned = true;
      },
    },
  );
  await ready;
  let competingCleanup = 0;
  await f.run(
    async () => {
      workerCalls++;
      return fakeGrade("one");
    },
    {
      cleanupInterruptedTrial: async () => {
        competingCleanup++;
      },
    },
  );
  expect(competingCleanup).toBe(0);
  expect(workerCalls).toBe(0);
  release();
  await retry;
  expect(workerCalls).toBe(1);
  expect(f.store.status("fixture").counts.completed).toBe(1);
});

test("experiment checkpoint rollback cannot expose a partial grade or completion", async () => {
  const f = await fixture({ scenarios: ["one"] });
  const claim = f.store.claim("fixture", { id: "owner", host: "test", pid: 1 }, f.directory)!;
  const db = new Database(f.path);
  cleanups.push(async () => db.close());
  db.run(`CREATE TRIGGER block_checkpoint BEFORE UPDATE OF state ON trials
    WHEN NEW.state = 'completed' BEGIN SELECT RAISE(ABORT, 'checkpoint blocked'); END`);
  expect(() => f.store.checkpoint(claim, fakeGrade("one"))).toThrow("checkpoint blocked");
  expect(f.store.status("fixture").counts).toEqual({
    pending: 0,
    running: 1,
    completed: 0,
    infra_failed: 0,
  });
  expect(f.store.results("fixture")).toEqual([]);
  expect(f.store.attempts("fixture")).toEqual([
    expect.objectContaining({
      state: "running",
      passed: null,
      harness: "claude",
      modelId: "sonnet",
    }),
  ]);
  db.run("DROP TRIGGER block_checkpoint");
  expect(f.store.checkpoint(claim, fakeGrade("one", false))).toBe(true);
  expect(f.store.status("fixture").failedGrades).toBe(1);
  expect(f.store.checkpoint(claim, fakeGrade("one", true))).toBe(false);
  expect(f.store.results("fixture")).toEqual([expect.objectContaining({ success: false })]);
});

test("experiment cleanup failures leave the trial retryable without launching a replacement", async () => {
  const f = await fixture({ scenarios: ["one"], concurrency: 1 });
  await f.run(async () => {
    throw new Error("controller interrupted");
  });
  let workerCalls = 0;
  await f.run(
    async () => {
      workerCalls++;
      return fakeGrade("one");
    },
    {
      cleanupInterruptedTrial: async () => {
        throw new Error("cleanup unavailable");
      },
    },
  );
  expect(workerCalls).toBe(0);
  expect(f.store.status("fixture").counts.infra_failed).toBe(1);
  expect(f.store.attempts("fixture")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ error: "cleanup unavailable", state: "infra_failed" }),
    ]),
  );
  await f.run(async () => {
    workerCalls++;
    return fakeGrade("one");
  });
  expect(workerCalls).toBe(1);
  expect(f.store.status("fixture").counts.completed).toBe(1);
});

test("experiment resume cleans a claim that crashed before creating its attempt directory", async () => {
  const f = await fixture({ scenarios: ["one"], concurrency: 1 });
  const abandoned = f.store.claim(
    "fixture",
    { id: "dead", host: "other-host", pid: 1 },
    join(f.directory, "artifacts"),
  )!;
  f.store.reclaim("fixture", Date.now() + 120_000);
  const cleaned: string[] = [];
  await f.run(
    async ({ scenario }) => {
      expect(cleaned).toEqual([abandoned.out]);
      return fakeGrade(scenario);
    },
    {
      cleanupInterruptedTrial: async (out) => {
        expect(await readdir(out)).toEqual([]);
        cleaned.push(out);
      },
    },
  );
  expect(f.store.status("fixture").counts.completed).toBe(1);
});

test("experiment stale completions cannot overwrite a reclaimed attempt", async () => {
  const f = await fixture({ scenarios: ["one"], concurrency: 1 });
  const stale = f.store.claim("fixture", { id: "old", host: "other-host", pid: 1 }, f.directory)!;
  expect(f.store.reclaim("fixture", Date.now() + 120_000)).toBe(1);
  const current = f.store.claim("fixture", { id: "new", host: "other-host", pid: 1 }, f.directory)!;
  expect(f.store.checkpoint(stale, { ...fakeGrade("one"), error: "stale" })).toBe(false);
  expect(f.store.checkpoint(current, { ...fakeGrade("one", false), error: "current" })).toBe(true);
  expect(f.store.results("fixture")).toEqual([
    expect.objectContaining({ error: "current", success: false }),
  ]);
  expect(current.out).not.toBe(stale.out);
});

test("experiment infrastructure failures are attempted once per explicit resume, not in a retry loop", async () => {
  const f = await fixture({ scenarios: ["one"] });
  let calls = 0;
  const worker: TrialWorker = async () => {
    calls++;
    throw new Error("offline");
  };
  await f.run(worker);
  await f.run(worker);
  await f.run(worker);
  expect(calls).toBe(3);
  expect(f.store.results("fixture")).toEqual([]);
  expect(f.store.attempts("fixture")).toHaveLength(3);
  expect(f.store.status("fixture").counts.infra_failed).toBe(1);
});

test("experiment source mismatch cannot claim work and a label cannot replace an existing plan", async () => {
  const f = await fixture();
  let called = false;
  const failure = await f
    .run(
      async () => {
        called = true;
        return fakeGrade("one");
      },
      { fingerprint: "changed" },
    )
    .catch((error) => (error instanceof Error ? error.message : "unexpected error"));
  expect(failure).toContain("Source fingerprint changed");
  expect(called).toBe(false);
  expect(f.store.attempts("fixture")).toEqual([]);
  expect(() => f.store.create("fixture", "changed", { ...f.config, seed: 99 })).toThrow(
    "already exists",
  );
  expect(f.store.get("fixture").config.seed).toBe(7);
});

test("experiment fingerprint includes uncommitted source but excludes its mutable ledger and artifacts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "experiment-source-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const git = Bun.spawn(["git", "init", directory], { stdout: "pipe", stderr: "pipe" });
  if ((await git.exited) !== 0) throw new Error(await new Response(git.stderr).text());
  const source = join(directory, "source.ts");
  const ledger = join(directory, "ledger.sqlite");
  await writeFile(source, "export const value = 1;");
  const original = await sourceFingerprint(directory, [ledger]);
  await writeFile(ledger, "mutable checkpoint bytes");
  expect(await sourceFingerprint(directory, [ledger])).toBe(original);
  await writeFile(source, "export const value = 2;");
  expect(await sourceFingerprint(directory, [ledger])).not.toBe(original);
});

test("experiment source changes during work stop new claims and cannot checkpoint mixed-source grades", async () => {
  const f = await fixture({ concurrency: 1 });
  let source = "source";
  let calls = 0;
  const currentFingerprint = async () => source;
  await f.run(
    async ({ scenario }) => {
      calls++;
      source = "changed";
      return fakeGrade(scenario);
    },
    { currentFingerprint },
  );
  expect(calls).toBe(1);
  expect(f.store.results("fixture")).toEqual([]);
  expect(f.store.status("fixture").counts).toEqual({
    pending: 2,
    running: 0,
    completed: 0,
    infra_failed: 1,
  });
  source = "source";
  await f.run(
    async ({ scenario }) => {
      calls++;
      return fakeGrade(scenario);
    },
    { currentFingerprint },
  );
  expect(calls).toBe(4);
  expect(f.store.status("fixture").counts.completed).toBe(3);
});

test("experiment stop drains in-flight work and leaves unclaimed trials for resume", async () => {
  const f = await fixture({ concurrency: 1 });
  const abort = new AbortController();
  const seen: string[] = [];
  await f.run(
    async ({ scenario }) => {
      seen.push(scenario);
      abort.abort();
      return fakeGrade(scenario);
    },
    { signal: abort.signal },
  );
  expect(seen).toEqual(["one"]);
  expect(f.store.status("fixture").counts).toEqual({
    pending: 2,
    running: 0,
    completed: 1,
    infra_failed: 0,
  });
  await f.run(async ({ scenario }) => {
    seen.push(scenario);
    return fakeGrade(scenario);
  });
  expect(seen).toEqual(["one", "two", "three"]);
});

test("experiment CLI returns filtered compact metrics and exposes raw records only on request", async () => {
  const f = await fixture({ scenarios: ["one", "two"], concurrency: 1 });
  await f.run(async ({ scenario }) => {
    const grade = fakeGrade(scenario);
    grade.record.replies = ["private-transcript-marker"];
    return grade;
  });
  const cli = async (...args: string[]) => {
    const child = Bun.spawn(
      [process.execPath, resolve(import.meta.dirname, "cli.ts"), ...args, "--store", f.path],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { exit, stdout, stderr };
  };
  const compact = await cli("results", "fixture", "--scenario", "one");
  expect({ exit: compact.exit, stderr: compact.stderr }).toEqual({ exit: 0, stderr: "" });
  const metrics = JSON.parse(compact.stdout);
  expect(metrics.metrics.summary.runs).toBe(1);
  expect(metrics.trials).toEqual([
    expect.objectContaining({
      trialId: expect.any(Number),
      attemptId: expect.any(String),
      scenario: "one",
      harness: "claude",
      modelId: "sonnet",
    }),
  ]);
  expect(compact.stdout).not.toContain("private-transcript-marker");
  expect(metrics.runs).toBeUndefined();
  const trialId = f.store.results("fixture", { scenario: "two" })[0]!.trialId;
  const detailed = await cli(
    "results",
    "fixture",
    "--trial",
    String(trialId),
    "--raw",
    "--artifacts",
  );
  const detail = JSON.parse(detailed.stdout);
  expect(detail.runs).toEqual([expect.objectContaining({ scenario: "two" })]);
  expect(detail.runs[0].record.turns[0].usage).toMatchObject({ inputTokens: 12, outputTokens: 3 });
  expect(detailed.stdout).not.toContain("private-transcript-marker");
  expect(detail.attempts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        out: expect.stringContaining("attempts"),
        harness: "claude",
        modelId: "sonnet",
      }),
    ]),
  );
  const trace = await cli("trace", "fixture", "--trial", String(trialId));
  const metadata = JSON.parse(trace.stdout);
  expect(metadata.attempts).toEqual([
    expect.objectContaining({
      scenario: "two",
      model: "sonnet",
      harness: "claude",
      modelId: "sonnet",
    }),
  ]);
  expect(trace.stdout).not.toContain("private-transcript-marker");
  const missing = await cli("status", "absent");
  expect(missing.exit).toBe(2);
  expect(JSON.parse(missing.stderr)).toEqual({
    error: { code: "EXPERIMENT_ERROR", message: "Unknown experiment absent." },
  });
  const invalid = await cli("resume", "fixture", "--concurrency", "4");
  expect(invalid.exit).toBe(2);
  expect(JSON.parse(invalid.stderr).error.message).toContain("--concurrency is not supported");
});
