import type { ExperimentConfig } from "../plan.ts";
import { index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

export const experiments = sqliteTable("experiments", {
  label: text().primaryKey().notNull(),
  fingerprint: text().notNull(),
  kind: text().$type<ExperimentConfig["kind"]>().notNull(),
  repeat_count: integer().notNull(),
  seed: integer().notNull(),
  amnesia: integer().notNull(),
  concurrency: integer().notNull(),
  max_trials: integer().notNull(),
  created_at: integer().notNull(),
});

export const trials = sqliteTable(
  "trials",
  {
    id: integer().primaryKey(),
    experiment: text()
      .notNull()
      .references(() => experiments.label),
    scenario: text().notNull(),
    model: text().notNull(),
    harness: text().notNull(),
    model_id: text().notNull(),
    repeat_index: integer().notNull(),
    seed: integer().notNull(),
    state: text()
      .$type<"pending" | "running" | "completed" | "infra_failed">()
      .notNull()
      .default("pending"),
  },
  (table) => [unique().on(table.experiment, table.scenario, table.model, table.repeat_index)],
);

export const attempts = sqliteTable(
  "attempts",
  {
    id: text().primaryKey().notNull(),
    trial_id: integer()
      .notNull()
      .references(() => trials.id),
    owner: text().notNull(),
    pid: integer().notNull(),
    host: text().notNull(),
    heartbeat: integer().notNull(),
    started_at: integer().notNull(),
    finished_at: integer(),
    state: text().notNull(),
    out: text().notNull(),
    cleanup_done: integer().notNull().default(0),
    error: text(),
    passed: integer(),
  },
  (table) => [index("attempts_trial").on(table.trial_id)],
);
