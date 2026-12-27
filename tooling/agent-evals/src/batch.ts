import { diagnostic } from "./evidence.ts";
import { settleWorkers } from "./lifetime.ts";
import { positiveInteger, runLabel } from "./options.ts";
import { runDirectory, runScenario, type ModelTarget, type RunRecord } from "./runner.ts";
import type { Check, Scenario } from "./scenario.ts";
import { accountsDirectory, pickTargets } from "./targets.ts";
import { createEvalDatabase } from "./world/database.ts";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export const evalsRoot = resolve(import.meta.dirname, "../../../.runtime/evals");

export function assertIsolatedWorker(
  environment: NodeJS.ProcessEnv = process.env,
  hasMarker = existsSync("/.dockerenv") || existsSync("/run/.containerenv"),
) {
  if (environment.EVALS_ISOLATED !== "1" || !hasMarker)
    throw new Error(
      "Evaluation workers require EVALS_ISOLATED=1 inside a container. Use bun run evals guidance.",
    );
}

export function batchArgOptions(defaults: { label: string; models: string; concurrency: string }) {
  return {
    label: { type: "string" as const, default: defaults.label },
    models: { type: "string" as const, default: defaults.models },
    repeat: { type: "string" as const, default: "1" },
    concurrency: { type: "string" as const, default: defaults.concurrency },
    compare: { type: "string" as const },
  };
}

export interface BatchOptions {
  label: string;
  compare: string | undefined;
  repeat: number;
  concurrency: number;
  picked: ModelTarget[];
  out: string;
}

export function resolveBatchOptions(
  values: {
    label: string;
    models: string;
    repeat: string;
    concurrency: string;
    compare?: string;
  },
  root = evalsRoot,
): BatchOptions {
  const label = runLabel(values.label);
  const compare = values.compare ? runLabel(values.compare) : undefined;
  const repeat = positiveInteger(values.repeat, "repeat");
  const concurrency = positiveInteger(values.concurrency, "concurrency");
  const picked = pickTargets(values.models);
  if (new Set(picked).size !== picked.length) throw new Error("Choose each model only once.");
  return { label, compare, repeat, concurrency, picked, out: join(root, label) };
}

export async function prepareRunDirectory(out: string, label: string) {
  await mkdir(dirname(out), { recursive: true });
  // Never overwrite earlier repeats: every invocation must use a fresh label.
  await mkdir(out).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST")
      throw new Error(
        `Run label ${label} already exists. Choose a fresh label to preserve its evidence.`,
      );
    throw error;
  });
  await mkdir(join(out, "runs"), { recursive: true });
}

export async function loadRuns<T>(label: string, root = evalsRoot): Promise<T[]> {
  const directory = join(root, label, "runs");
  const files = (await readdir(directory)).sort();
  const runs: T[] = [];
  for (const file of files) {
    const parsed: T = JSON.parse(await readFile(join(directory, file), "utf8"));
    runs.push(parsed);
  }
  return runs;
}

export async function runBatch<S extends Scenario, R>(config: {
  options: BatchOptions;
  scenarios: readonly S[];
  checkOnError?: boolean;
  prepareScenario?: (scenario: S) => S;
  prepareTarget?: (target: ModelTarget) => ModelTarget;
  grade: (scenario: S, index: number, record: RunRecord, checks: Check[]) => R;
  formatLine: (scenario: S, target: ModelTarget, index: number, run: R) => string;
}): Promise<R[]> {
  assertIsolatedWorker();
  const { options, scenarios, checkOnError = false } = config;
  await prepareRunDirectory(options.out, options.label);
  const accounts = await accountsDirectory(options.label);
  let database: Awaited<ReturnType<typeof createEvalDatabase>>;
  try {
    database = await createEvalDatabase();
  } catch (error) {
    await rm(accounts, { recursive: true, force: true });
    throw error;
  }
  const jobs = scenarios.flatMap((scenario) =>
    options.picked.flatMap((target) =>
      Array.from({ length: options.repeat }, (_, index) => ({ scenario, target, index })),
    ),
  );
  const recorded: { file: string; run: R }[] = [];
  let next = 0;
  async function worker() {
    for (;;) {
      const job = jobs.at(next++);
      if (!job) return;
      const { scenario, target, index } = job;
      const directory = await runDirectory(accounts, scenario.id, target.label);
      const activeScenario = config.prepareScenario ? config.prepareScenario(scenario) : scenario;
      const activeTarget = config.prepareTarget ? config.prepareTarget(target) : target;
      const { record, world, close } = await runScenario(
        database.db,
        directory,
        activeScenario,
        activeTarget,
      );
      let checks: Check[] = [];
      if (world && (checkOnError || !record.error))
        try {
          checks = await scenario.check(world, record);
        } catch (error) {
          record.error = [record.error, `check failed: ${diagnostic(error)}`]
            .filter(Boolean)
            .join("; ");
        }
      try {
        await close();
      } catch (error) {
        record.error = [record.error, `cleanup failed: ${diagnostic(error)}`]
          .filter(Boolean)
          .join("; ");
      }
      const run = config.grade(scenario, index, record, checks);
      const file = `${scenario.id}.${record.model}.${index}.json`;
      recorded.push({ file, run });
      await writeFile(join(options.out, "runs", file), JSON.stringify(run, null, 2));
      console.log(config.formatLine(scenario, target, index, run));
    }
  }
  const failures: unknown[] = [];
  try {
    await settleWorkers(Array.from({ length: options.concurrency }, worker));
  } catch (error) {
    failures.push(error);
  }
  try {
    await database.close();
  } catch (error) {
    failures.push(error);
  }
  try {
    await rm(accounts, { recursive: true, force: true });
  } catch (error) {
    failures.push(error);
  }
  if (failures.length)
    throw new AggregateError(
      failures.map((error) => new Error(diagnostic(error))),
      "Evaluation batch failed",
    );
  recorded.sort((a, b) => {
    if (a.file < b.file) return -1;
    if (a.file > b.file) return 1;
    return 0;
  });
  return recorded.map((entry) => entry.run);
}
