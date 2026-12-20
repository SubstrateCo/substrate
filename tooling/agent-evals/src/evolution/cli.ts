import { positiveInteger, runLabel } from "../options.ts";
import { runDirectory, runScenario } from "../runner.ts";
import type { Check } from "../scenario.ts";
import { accountsDirectory, pickTargets } from "../targets.ts";
import { createEvalDatabase } from "../world/database.ts";
import { changeCareers } from "./careers/changes.ts";
import { chiefOfStaff } from "./careers/chief-of-staff.ts";
import { fullNotebook, rollingInterest } from "./careers/long-memory.ts";
import { meetingFollowUp } from "./careers/meeting-follow-up.ts";
import { operationsMonth } from "./careers/operations-month.ts";
import { outcomeLearningCareers } from "./careers/outcome-learning.ts";
import { quietSignals } from "./careers/quiet-signals.ts";
import { recoveryLearningCareers } from "./careers/recovery-learning.ts";
import { returningInterest } from "./careers/returning-interest.ts";
import { reviewCleanup } from "./careers/review-cleanup.ts";
import { roleChange } from "./careers/role-change.ts";
import { roleWatchCareers } from "./careers/role-watch.ts";
import { creativeDetour, scopedLearningCareers } from "./careers/scoped-learning.ts";
import { taskVariantWatch } from "./careers/task-variant-watch.ts";
import {
  evolutionMarkdown,
  gradeEvolution,
  summarizeEvolution,
  type EvolutionRun,
} from "./report.ts";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const careers = [
  chiefOfStaff,
  fullNotebook,
  rollingInterest,
  meetingFollowUp,
  operationsMonth,
  quietSignals,
  returningInterest,
  reviewCleanup,
  ...roleWatchCareers,
  roleChange,
  ...changeCareers,
  ...scopedLearningCareers,
  creativeDetour,
  ...outcomeLearningCareers,
  ...recoveryLearningCareers,
  taskVariantWatch,
];

const { values } = parseArgs({
  options: {
    label: { type: "string", default: "evolution" },
    models: { type: "string", default: "sonnet" },
    careers: { type: "string" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    compare: { type: "string" },
    // The control arm: memory is emptied each day. Its runs are labelled <model>-amnesia.
    amnesia: { type: "boolean", default: false },
  },
});

const root = resolve(import.meta.dirname, "../../../../.runtime/evals");
const out = join(root, values.label);
runLabel(values.label);
if (values.compare) runLabel(values.compare);
const repeat = positiveInteger(values.repeat, "repeat");
const concurrency = positiveInteger(values.concurrency, "concurrency");
const picked = pickTargets(values.models);
if (new Set(picked).size !== picked.length) throw new Error("Choose each model only once.");
const wanted = values.careers?.split(",").map((id) => id.trim());
for (const id of wanted ?? [])
  if (!careers.some((entry) => entry.id === id)) throw new Error(`Unknown career ${id}.`);
const chosen = careers.filter((entry) =>
  wanted ? wanted.includes(entry.id) : entry !== operationsMonth,
);

const accounts = await accountsDirectory(values.label);
await mkdir(join(out, "runs"), { recursive: true });
const database = await createEvalDatabase();
const jobs = chosen.flatMap((career) =>
  picked.flatMap((target) =>
    Array.from({ length: repeat }, (_, index) => ({ career, target, index })),
  ),
);
let next = 0;
async function worker() {
  for (;;) {
    const job = jobs.at(next++);
    if (!job) return;
    const { career, target, index } = job;
    const directory = await runDirectory(accounts, career.id, target.label);
    const { record, world, close } = await runScenario(
      database.db,
      directory,
      values.amnesia ? { ...career, amnesia: true } : career,
      values.amnesia ? { ...target, label: `${target.label}-amnesia` } : target,
    );
    let checks: Check[] = [];
    // A career that stopped early is still graded on what it did.
    if (world)
      try {
        checks = await career.check(world, record);
      } catch (error) {
        record.error ??= `check failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    await close().catch(() => {});
    const run = gradeEvolution(career, index, record, checks);
    await writeFile(
      join(out, "runs", `${career.id}.${record.model}.${index}.json`),
      JSON.stringify(run, null, 2),
    );
    console.log(
      `${career.id} / ${target.label} / ${index}: ${run.overall}  ${run.turns} turns, ${run.calls} calls, ${run.minutes} min${run.error ? `  ERROR ${run.error}` : ""}`,
    );
  }
}
try {
  await Promise.all(Array.from({ length: concurrency }, worker));
} finally {
  await database.close();
  await rm(accounts, { recursive: true, force: true }).catch(() => {});
}

const runs: EvolutionRun[] = [];
for (const file of (await readdir(join(out, "runs"))).sort())
  runs.push(JSON.parse(await readFile(join(out, "runs", file), "utf8")));
// The earlier label's own run files, so that only matching career and model pairs compare.
const previous: EvolutionRun[] = [];
if (values.compare)
  for (const file of await readdir(join(root, values.compare, "runs")))
    previous.push(JSON.parse(await readFile(join(root, values.compare, "runs", file), "utf8")));
await writeFile(join(out, "summary.json"), JSON.stringify(summarizeEvolution(runs), null, 2));
const report = evolutionMarkdown(values.label, runs, values.compare ? previous : undefined);
await writeFile(join(out, "summary.md"), report);
console.log(`\n${report.split("\n## ").at(0)}`);
console.log(`Report: ${join(out, "summary.md")}`);
process.exit(0);
