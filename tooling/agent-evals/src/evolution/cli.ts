import { batchArgOptions, loadRuns, resolveBatchOptions, runBatch } from "../batch.ts";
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
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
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
    ...batchArgOptions({
      label: "evolution",
      models: "sonnet",
      concurrency: "4",
    }),
    careers: { type: "string" },
    // The control arm: memory is emptied each day. Its runs are labelled <model>-amnesia.
    amnesia: { type: "boolean", default: false },
  },
});

const options = resolveBatchOptions(values);
const wanted = values.careers?.split(",").map((id) => id.trim());
for (const id of wanted ?? [])
  if (!careers.some((entry) => entry.id === id)) throw new Error(`Unknown career ${id}.`);
const chosen = careers.filter((entry) =>
  wanted ? wanted.includes(entry.id) : entry !== operationsMonth,
);

const runs = await runBatch({
  options,
  scenarios: chosen,
  checkOnError: true,
  prepareScenario: values.amnesia ? (career) => ({ ...career, amnesia: true }) : undefined,
  prepareTarget: values.amnesia
    ? (target) => ({ ...target, label: `${target.label}-amnesia` })
    : undefined,
  grade: gradeEvolution,
  formatLine: (career, target, index, run) =>
    `${career.id} / ${target.label} / ${index}: ${run.overall}  ${run.turns} turns, ${run.calls} calls, ${run.minutes} min${run.error ? `  ERROR ${run.error}` : ""}`,
});

// The earlier label's own run files, so that only matching career and model pairs compare.
const previous = options.compare ? await loadRuns<EvolutionRun>(options.compare) : undefined;
await writeFile(
  join(options.out, "summary.json"),
  JSON.stringify(summarizeEvolution(runs), null, 2),
);
const report = evolutionMarkdown(options.label, runs, previous);
await writeFile(join(options.out, "summary.md"), report);
console.log(`\n${report.split("\n## ").at(0)}`);
console.log(`Report: ${join(options.out, "summary.md")}`);
process.exit(0);
