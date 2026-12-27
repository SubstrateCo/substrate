import { openExperimentDatabase } from "./database.ts";
import { ExperimentStore, localOwner } from "./store.ts";
import { fakeGrade } from "./test-support.ts";
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "eval-ledger-migrations-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, path: join(directory, "ledger.sqlite") };
}

function edit(path: string, sql: string) {
  const db = new Database(path, { create: true });
  try {
    db.run(`PRAGMA journal_mode = DELETE; ${sql}`);
  } finally {
    db.close();
  }
}

function expectUntouched(path: string, directory: string) {
  const before = readFileSync(path);
  const files = readdirSync(directory);
  expect(() => openExperimentDatabase(path)).toThrow("existing file was not changed");
  expect(readFileSync(path)).toEqual(before);
  expect(readdirSync(directory)).toEqual(files);
  // A failed constructor must release even its read-only handle on Windows.
  rmSync(path);
  expect(readdirSync(directory)).toEqual([]);
}

test("eval ledger migrations reject unversioned and unrelated databases without writes or WAL", () => {
  for (const sql of [
    "CREATE TABLE experiments (label TEXT PRIMARY KEY); INSERT INTO experiments VALUES ('legacy')",
    "CREATE TABLE unrelated (payload TEXT); INSERT INTO unrelated VALUES ('keep')",
    "CREATE TABLE unrelated (payload TEXT); PRAGMA journal_mode = WAL",
    "CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)",
    "CREATE TABLE __eval_ledger_migrations (wrong TEXT)",
    "PRAGMA application_id = 42",
  ]) {
    const f = fixture();
    edit(f.path, sql);
    expectUntouched(f.path, f.directory);
  }
});

test("eval ledger migrations reject changed, newer, missing and foreign migration history untouched", () => {
  for (const sql of [
    "UPDATE __eval_ledger_migrations SET hash = 'other-ledger'",
    "UPDATE __eval_ledger_migrations SET hash = 'other-ledger'; PRAGMA journal_mode = WAL",
    "UPDATE __eval_ledger_migrations SET created_at = created_at + 1",
    "INSERT INTO __eval_ledger_migrations (hash, created_at) VALUES ('future', 9999999999999)",
    "DELETE FROM __eval_ledger_migrations",
    "DROP TABLE measurement_checks",
    "CREATE TABLE unrelated (payload TEXT)",
    "ALTER TABLE measurement_results ADD COLUMN incompatible TEXT",
    "DROP INDEX attempts_trial",
  ]) {
    const f = fixture();
    openExperimentDatabase(f.path).close();
    edit(f.path, sql);
    expectUntouched(f.path, f.directory);
  }
});

test("eval ledger refuses incomplete WAL files instead of creating a missing SHM file", () => {
  const f = fixture();
  edit(f.path, "CREATE TABLE unrelated (payload TEXT)");
  writeFileSync(`${f.path}-wal`, "original WAL");
  const before = readFileSync(f.path);
  expect(() => openExperimentDatabase(f.path)).toThrow("WAL exists but SHM is missing");
  expect(readFileSync(f.path)).toEqual(before);
  expect(readFileSync(`${f.path}-wal`, "utf8")).toBe("original WAL");
  expect(readdirSync(f.directory)).toEqual(["ledger.sqlite", "ledger.sqlite-wal"]);
});

test("eval ledger migrations open fresh and repeated stores and release checkpoint handles", () => {
  const f = fixture();
  const config = {
    kind: "tools" as const,
    scenarios: ["one"],
    models: ["sonnet"],
    repeat: 1,
    seed: 7,
    amnesia: false,
    concurrency: 1,
    maxTrials: 20,
  };
  const first = new ExperimentStore(f.path);
  try {
    first.create("fixture", "source", config);
    const claim = first.claim("fixture", localOwner(), f.directory)!;
    first.checkpoint(claim, fakeGrade("one", false));
  } finally {
    first.close();
  }
  const second = new ExperimentStore(f.path);
  try {
    expect(second.status("fixture").counts.completed).toBe(1);
    expect(second.results("fixture")).toEqual([
      expect.objectContaining({ success: false, scenario: "one", seed: 7 }),
    ]);
  } finally {
    second.close();
  }
  const db = openExperimentDatabase(f.path);
  try {
    expect(db.query("SELECT COUNT(*) AS count FROM __eval_ledger_migrations").get()).toEqual({
      count: 1,
    });
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
  rmSync(f.path);
  expect(readdirSync(f.directory)).toEqual([]);
});

test("eval ledger migrated constraints reject invalid measurements and orphaned ledger records", () => {
  const f = fixture();
  const db = openExperimentDatabase(f.path);
  try {
    expect(() =>
      db.run(`INSERT INTO trials
        (experiment, scenario, model, harness, model_id, repeat_index, seed)
        VALUES ('missing', 'one', 'sonnet', 'claude', 'sonnet', 0, 7)`),
    ).toThrow("FOREIGN KEY");
    expect(() =>
      db.run(`INSERT INTO attempts
        (id, trial_id, owner, pid, host, heartbeat, started_at, state, out)
        VALUES ('orphan', 999, 'owner', 1, 'host', 0, 0, 'running', '')`),
    ).toThrow("FOREIGN KEY");
    db.run(`INSERT INTO experiments
      (label, fingerprint, kind, repeat_count, seed, amnesia, concurrency, max_trials, created_at)
      VALUES ('fixture', 'source', 'tools', 1, 7, 0, 1, 20, 0);
      INSERT INTO trials
      (id, experiment, scenario, model, harness, model_id, repeat_index, seed)
      VALUES (1, 'fixture', 'one', 'sonnet', 'claude', 'sonnet', 0, 7);
      INSERT INTO attempts
      (id, trial_id, owner, pid, host, heartbeat, started_at, state, out)
      VALUES ('a', 1, 'owner', 1, 'host', 0, 0, 'running', '');
      INSERT INTO measurement_results (attempt_id, success) VALUES ('a', 1);`);
    for (const sql of [
      "UPDATE measurement_results SET success = 2",
      "UPDATE measurement_results SET calls = -1",
      "UPDATE measurement_results SET calls = 1.5",
      "UPDATE measurement_results SET calls = 'not-a-number'",
      "UPDATE measurement_results SET seconds = 'not-a-number'",
      "UPDATE measurement_results SET error = x'FF'",
    ])
      expect(() => db.run(sql)).toThrow("CHECK");
    expect(() =>
      db.run(`INSERT INTO trials
        (experiment, scenario, model, harness, model_id, repeat_index, seed)
        VALUES ('fixture', 'one', 'sonnet', 'claude', 'sonnet', 0, 7)`),
    ).toThrow("UNIQUE");
    expect(() => db.run("DELETE FROM trials WHERE id = 1")).toThrow("FOREIGN KEY");
    db.run("DELETE FROM attempts WHERE id = 'a'");
    expect(db.query("SELECT COUNT(*) AS count FROM measurement_results").get()).toEqual({
      count: 0,
    });
  } finally {
    db.close();
  }
});

test("eval ledger resumes a sole crashed process from its committed WAL", async () => {
  const f = fixture();
  const outputRoot = join(f.directory, "artifacts");
  const planned = new ExperimentStore(f.path);
  try {
    planned.create("restart", "source", {
      kind: "tools",
      scenarios: ["saved", "crash"],
      models: ["sonnet"],
      repeat: 1,
      seed: 7,
      amnesia: false,
      concurrency: 1,
      maxTrials: 20,
    });
  } finally {
    planned.close();
  }
  const child = Bun.spawn(
    [process.execPath, resolve(import.meta.dirname, "crash-worker.fixture.ts"), f.path, outputRoot],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [exit, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  expect({ exit, stderr }).toEqual({ exit: 17, stderr: "" });
  const resumed = new ExperimentStore(f.path);
  try {
    expect(resumed.status("restart").counts).toEqual({
      pending: 0,
      running: 1,
      completed: 1,
      infra_failed: 0,
    });
    expect(resumed.reclaim("restart")).toBe(1);
    const claim = resumed.claim("restart", localOwner(), outputRoot)!;
    expect(claim.scenario).toBe("crash");
    expect(claim.previousAttempts).toHaveLength(1);
    resumed.checkpoint(claim, fakeGrade("crash"));
    expect(resumed.results("restart")).toEqual([
      expect.objectContaining({ scenario: "saved", success: false }),
      expect.objectContaining({ scenario: "crash", success: true }),
    ]);
  } finally {
    resumed.close();
  }
});
