import { batchArgOptions, loadRuns, resolveBatchOptions, runBatch } from "./batch.ts";
import { priorityCoverage } from "./priority.ts";
import { grade, markdown, summarize, type GradedRun } from "./report.ts";
import { selectScenarios } from "./selection.ts";
import { targets } from "./targets.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    ...batchArgOptions({
      label: "run",
      models: targets.map((target) => target.label).join(","),
      concurrency: "6",
    }),
    scenarios: { type: "string" },
    areas: { type: "string" },
    core: { type: "boolean", default: false },
    suite: { type: "string" },
  },
});

const options = resolveBatchOptions(values);
const chosen = selectScenarios(values);

const graded = await runBatch({
  options,
  scenarios: chosen,
  grade: (scenario, _index, record, checks) => grade(scenario, record, checks),
  formatLine: (scenario, target, _index, result) => {
    const failed = result.checks.filter((entry) => !entry.pass).map((entry) => entry.name);
    return `${result.success ? "PASS" : "FAIL"} ${scenario.id} / ${target.label}  ${result.calls} calls, ${result.errors} failed, ${result.seconds}s${result.error ? `  ERROR ${result.error}` : ""}${failed.length ? `  [${failed.join("; ")}]` : ""}`;
  },
});
graded.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.model.localeCompare(b.model));

const previous = options.compare ? await loadRuns<GradedRun>(options.compare) : undefined;
const summary = summarize(graded);
await writeFile(join(options.out, "summary.json"), JSON.stringify(summary, null, 2));
const report = markdown(options.label, graded, previous);
const coverage = values.suite === "priority" ? `\n${priorityCoverage(graded)}` : "";
await writeFile(join(options.out, "summary.md"), report + coverage);
console.log(`\n${report.split("## By scenario")[0]}`);
console.log(`Report: ${join(options.out, "summary.md")}`);
process.exit(graded.every((run) => run.success) ? 0 : 1);
