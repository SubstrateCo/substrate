import { pickTargets } from "../targets.ts";
import type { TrialGrade } from "./grade.ts";
import { createMeasurements, readMeasurements, writeMeasurements } from "./measurements.ts";
import { experimentLabel, planTrials, type ExperimentConfig, type TrialSpec } from "./plan.ts";
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import { z } from "zod";

interface ModelIdentity {
  label: string;
  harness: string;
  modelId: string;
}

export interface Experiment {
  label: string;
  fingerprint: string;
  config: ExperimentConfig;
  createdAt: number;
  targets: ModelIdentity[];
}

interface TrialRow extends TrialSpec {
  id: number;
  state: "pending" | "running" | "completed" | "infra_failed";
  harness: string;
  modelId: string;
}

interface AttemptRow {
  id: string;
  trial_id: number;
  owner: string;
  pid: number;
  host: string;
  heartbeat: number;
  started_at: number;
  finished_at: number | null;
  state: string;
  out: string;
  cleanup_done: number;
  error: string | null;
  passed: number | null;
  scenario: string;
  model: string;
  harness: string;
  modelId: string;
  seed: number;
  repeatIndex: number;
}

export interface Claim extends TrialSpec {
  trialId: number;
  attemptId: string;
  out: string;
  previousAttempts: { attemptId: string; out: string }[];
  harness: string;
  modelId: string;
}

export interface Owner {
  id: string;
  pid: number;
  host: string;
}

export function localOwner(): Owner {
  return { id: randomUUID(), pid: process.pid, host: hostname() };
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

export class ExperimentStore {
  private readonly db: Database;

  constructor(readonly path: string) {
    mkdirSync(dirname(resolve(path)), { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.run(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS experiments (
        label TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        kind TEXT NOT NULL,
        repeat_count INTEGER NOT NULL,
        seed INTEGER NOT NULL,
        amnesia INTEGER NOT NULL,
        concurrency INTEGER NOT NULL,
        max_trials INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trials (
        id INTEGER PRIMARY KEY,
        experiment TEXT NOT NULL REFERENCES experiments(label),
        scenario TEXT NOT NULL,
        model TEXT NOT NULL,
        harness TEXT NOT NULL,
        model_id TEXT NOT NULL,
        repeat_index INTEGER NOT NULL,
        seed INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending',
        UNIQUE(experiment, scenario, model, repeat_index)
      );
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY,
        trial_id INTEGER NOT NULL REFERENCES trials(id),
        owner TEXT NOT NULL,
        pid INTEGER NOT NULL,
        host TEXT NOT NULL,
        heartbeat INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        state TEXT NOT NULL,
        out TEXT NOT NULL,
        cleanup_done INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        passed INTEGER
      );
      CREATE INDEX IF NOT EXISTS attempts_trial ON attempts(trial_id);
    `);
    createMeasurements(this.db);
  }

  close() {
    this.db.close();
  }

  create(label: string, fingerprint: string, config: ExperimentConfig) {
    experimentLabel(label);
    if (!fingerprint) throw new Error("A source fingerprint is required.");
    const trials = planTrials(config);
    const targets = pickTargets(config.models.join(","));
    this.db
      .transaction(() => {
        if (this.db.query("SELECT 1 FROM experiments WHERE label = ?").get(label))
          throw new Error(
            `Experiment ${label} already exists. Use resume or choose another label.`,
          );
        this.db
          .query("INSERT INTO experiments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(
            label,
            fingerprint,
            config.kind,
            config.repeat,
            config.seed,
            Number(config.amnesia),
            config.concurrency,
            config.maxTrials,
            Date.now(),
          );
        const insert = this.db.query(
          "INSERT INTO trials (experiment, scenario, model, harness, model_id, repeat_index, seed) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        for (const trial of trials) {
          const target = targets.find((entry) => entry.label === trial.model)!;
          insert.run(
            label,
            trial.scenario,
            trial.model,
            target.harness,
            target.model,
            trial.repeatIndex,
            trial.seed,
          );
        }
      })
      .immediate();
    return this.get(label);
  }

  get(label: string): Experiment {
    const row = this.db
      .query<
        {
          label: string;
          fingerprint: string;
          kind: ExperimentConfig["kind"];
          repeat_count: number;
          seed: number;
          amnesia: number;
          concurrency: number;
          max_trials: number;
          created_at: number;
        },
        [string]
      >("SELECT * FROM experiments WHERE label = ?")
      .get(label);
    if (!row) throw new Error(`Unknown experiment ${label}.`);
    const targets = this.db
      .query<ModelIdentity, [string]>(
        `SELECT model AS label, harness, model_id AS modelId FROM trials WHERE experiment = ?
       GROUP BY model, harness, model_id ORDER BY MIN(id)`,
      )
      .all(label);
    const scenarios = this.db
      .query<{ scenario: string }, [string]>(
        "SELECT scenario FROM trials WHERE experiment = ? GROUP BY scenario ORDER BY MIN(id)",
      )
      .all(label)
      .map((entry) => entry.scenario);
    return {
      label: row.label,
      fingerprint: row.fingerprint,
      config: {
        kind: row.kind,
        scenarios,
        models: targets.map((target) => target.label),
        repeat: row.repeat_count,
        seed: row.seed,
        amnesia: Boolean(row.amnesia),
        concurrency: row.concurrency,
        maxTrials: row.max_trials,
      },
      createdAt: row.created_at,
      targets,
    };
  }

  list() {
    return this.db
      .query<{ label: string }, []>("SELECT label FROM experiments ORDER BY created_at, label")
      .all()
      .map(({ label }) => this.status(label));
  }

  status(label: string) {
    const experiment = this.get(label);
    const counts = { pending: 0, running: 0, completed: 0, infra_failed: 0 };
    for (const row of this.db
      .query<{ state: keyof typeof counts; count: number }, [string]>(
        "SELECT state, COUNT(*) AS count FROM trials WHERE experiment = ? GROUP BY state",
      )
      .all(label))
      counts[row.state] = row.count;
    const failedGrades = this.db
      .query<{ count: number }, [string]>(
        `SELECT COUNT(*) AS count FROM attempts JOIN trials ON trials.id = attempts.trial_id
       WHERE trials.experiment = ? AND attempts.state = 'completed' AND attempts.passed = 0`,
      )
      .get(label)!.count;
    return {
      ...experiment,
      counts,
      failedGrades,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
    };
  }

  attempts(label: string) {
    this.get(label);
    return this.db
      .query<AttemptRow, [string]>(
        `SELECT attempts.*, trials.scenario, trials.model, trials.harness, trials.model_id AS modelId,
         trials.seed, trials.repeat_index AS repeatIndex
         FROM attempts JOIN trials ON trials.id = attempts.trial_id
         WHERE trials.experiment = ? ORDER BY attempts.started_at, attempts.id`,
      )
      .all(label);
  }

  results(label: string, filters: { trial?: number; scenario?: string; model?: string } = {}) {
    const experiment = this.get(label);
    return this.db
      .query<
        {
          id: number;
          attemptId: string;
          scenario: string;
          model: string;
          harness: string;
          modelId: string;
          seed: number;
          repeatIndex: number;
        },
        [
          string,
          number | null,
          number | null,
          string | null,
          string | null,
          string | null,
          string | null,
        ]
      >(
        `SELECT trials.id, attempts.id AS attemptId, scenario, model, harness,
         model_id AS modelId, seed, repeat_index AS repeatIndex
         FROM trials JOIN attempts ON attempts.trial_id = trials.id AND attempts.state = 'completed'
         WHERE experiment = ? AND trials.state = 'completed'
         AND (? IS NULL OR trials.id = ?)
         AND (? IS NULL OR scenario = ?)
         AND (? IS NULL OR model = ?)
         ORDER BY trials.id`,
      )
      .all(
        label,
        filters.trial ?? null,
        filters.trial ?? null,
        filters.scenario ?? null,
        filters.scenario ?? null,
        filters.model ?? null,
        filters.model ?? null,
      )
      .map((row) => {
        const measurements = readMeasurements(this.db, row.attemptId);
        const record = z
          .looseObject({ turns: z.array(z.looseObject({})) })
          .parse(measurements.record);
        const identity = {
          scenario: row.scenario,
          model: experiment.config.amnesia ? `${row.model}-amnesia` : row.model,
          modelLabel: row.model,
          harness: row.harness,
          modelId: row.modelId,
          trialId: row.id,
          attemptId: row.attemptId,
          seed: row.seed,
          repeatIndex: row.repeatIndex,
        };
        return {
          ...measurements,
          ...identity,
          record: {
            ...record,
            ...identity,
            turns: record.turns.map((turn) => ({
              ...turn,
              harness: turn.harness ?? row.harness,
              modelId: turn.modelId ?? row.modelId,
              model: turn.model ?? identity.model,
            })),
          },
        };
      });
  }

  trials(label: string) {
    this.get(label);
    return this.db
      .query(
        `SELECT id, scenario, model, harness, model_id AS modelId, repeat_index AS repeatIndex, seed, state
         FROM trials WHERE experiment = ? ORDER BY id`,
      )
      .all(label);
  }

  reclaim(label: string, now = Date.now()) {
    this.get(label);
    return this.db
      .transaction(() => {
        const active = this.db
          .query<
            { id: string; trial_id: number; pid: number; host: string; heartbeat: number },
            [string]
          >(
            `SELECT attempts.* FROM attempts JOIN trials ON trials.id = attempts.trial_id
           WHERE trials.experiment = ? AND attempts.state = 'running'`,
          )
          .all(label);
        let reclaimed = 0;
        for (const attempt of active) {
          // A live local process can be paused. Do not steal its work because a timer was late.
          const abandoned =
            attempt.host === hostname()
              ? !processAlive(attempt.pid)
              : attempt.heartbeat < now - 60_000;
          if (!abandoned) continue;
          this.db
            .query(
              "UPDATE attempts SET state = 'infra_failed', error = ?, finished_at = ? WHERE id = ?",
            )
            .run("Controller exited before checkpoint.", now, attempt.id);
          this.db
            .query("UPDATE trials SET state = 'infra_failed' WHERE id = ?")
            .run(attempt.trial_id);
          reclaimed++;
        }
        return reclaimed;
      })
      .immediate();
  }

  claim(label: string, owner: Owner, outputRoot: string): Claim | undefined {
    const experiment = this.get(label);
    return this.db
      .transaction(() => {
        const active = this.db
          .query<{ count: number }, [string]>(
            "SELECT COUNT(*) AS count FROM trials WHERE experiment = ? AND state = 'running'",
          )
          .get(label)!;
        if (active.count >= experiment.config.concurrency) return undefined;
        const trial = this.db
          .query<TrialRow, [string, string]>(
            `SELECT id, scenario, model, harness, model_id AS modelId, repeat_index AS repeatIndex, seed, state FROM trials
           WHERE experiment = ? AND state IN ('pending', 'infra_failed')
           AND NOT EXISTS (SELECT 1 FROM attempts WHERE trial_id = trials.id AND owner = ?)
           ORDER BY id LIMIT 1`,
          )
          .get(label, owner.id);
        if (!trial) return undefined;
        const previousAttempts = this.db
          .query<{ attemptId: string; out: string }, [number]>(
            `SELECT id AS attemptId, out FROM attempts
           WHERE trial_id = ? AND state = 'infra_failed' AND cleanup_done = 0 ORDER BY started_at`,
          )
          .all(trial.id);
        for (const attempt of previousAttempts) {
          const expected = resolve(
            outputRoot,
            experimentLabel(label),
            "attempts",
            attempt.attemptId,
          );
          if (attempt.out !== expected)
            throw new Error(
              "The artifact root changed. Restore the original store and artifact paths.",
            );
        }
        const attemptId = randomUUID();
        const out = resolve(outputRoot, experimentLabel(label), "attempts", attemptId);
        const now = Date.now();
        this.db
          .query(
            `INSERT INTO attempts
           (id, trial_id, owner, pid, host, heartbeat, started_at, state, out)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?)`,
          )
          .run(attemptId, trial.id, owner.id, owner.pid, owner.host, now, now, out);
        this.db.query("UPDATE trials SET state = 'running' WHERE id = ?").run(trial.id);
        return {
          trialId: trial.id,
          attemptId,
          out,
          scenario: trial.scenario,
          model: trial.model,
          repeatIndex: trial.repeatIndex,
          seed: trial.seed,
          previousAttempts,
          harness: trial.harness,
          modelId: trial.modelId,
        };
      })
      .immediate();
  }

  heartbeat(owner: Owner) {
    this.db
      .query("UPDATE attempts SET heartbeat = ? WHERE owner = ? AND state = 'running'")
      .run(Date.now(), owner.id);
  }

  cleaned(attemptId: string) {
    this.db
      .query("UPDATE attempts SET cleanup_done = 1 WHERE id = ? AND state = 'infra_failed'")
      .run(attemptId);
  }

  checkpoint(claim: Claim, result: TrialGrade) {
    return this.finish(claim, result, null);
  }

  infraFailure(claim: Claim, error: Error | string) {
    return this.finish(claim, null, error instanceof Error ? error.message : String(error));
  }

  private finish(claim: Claim, result: TrialGrade | null, error: string | null) {
    return this.db
      .transaction(() => {
        const changed = this.db
          .query(
            "UPDATE attempts SET state = ?, error = ?, finished_at = ?, cleanup_done = ?, passed = ? WHERE id = ? AND trial_id = ? AND state = 'running'",
          )
          .run(
            result === null ? "infra_failed" : "completed",
            error,
            Date.now(),
            result === null ? 0 : 1,
            result === null ? null : Number(result.success),
            claim.attemptId,
            claim.trialId,
          );
        if (!changed.changes) return false;
        if (result !== null) writeMeasurements(this.db, claim.attemptId, result);
        this.db
          .query("UPDATE trials SET state = ? WHERE id = ?")
          .run(result === null ? "infra_failed" : "completed", claim.trialId);
        return true;
      })
      .immediate();
  }
}
