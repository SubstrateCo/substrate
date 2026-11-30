import type { GradedRun } from "./report.ts";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Per-model cost of a run, with the change against an earlier run on the scenarios both ran. */
const [label, before] = process.argv.slice(2);
if (!label) throw new Error("Usage: compare.ts <label> [earlier-label]");
const root = resolve(import.meta.dirname, "../../../.runtime/evals");

async function load(name: string) {
  const directory = join(root, name, "runs");
  const runs: GradedRun[] = [];
  for (const file of await readdir(directory))
    runs.push(JSON.parse(await readFile(join(directory, file), "utf8")));
  return runs;
}

const mean = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const turns = (run: GradedRun) => run.record.turns;
const metrics = {
  "Success %": (run: GradedRun) => (run.success ? 100 : 0),
  Calls: (run: GradedRun) => run.calls,
  "Failed calls": (run: GradedRun) => run.errors,
  Questions: (run: GradedRun) => run.questions,
  // The largest context of a run: what the session carried when it ended.
  "Context tokens": (run: GradedRun) =>
    Math.max(0, ...turns(run).map((turn) => turn.usage?.contextUsed ?? 0)),
  "Input tokens": (run: GradedRun) =>
    turns(run).reduce(
      (sum, turn) => sum + (turn.usage?.inputTokens ?? 0) + (turn.usage?.cachedInputTokens ?? 0),
      0,
    ),
  "Output tokens": (run: GradedRun) => run.outputTokens,
  "Result bytes": (run: GradedRun) =>
    turns(run).reduce(
      (sum, turn) => sum + turn.calls.reduce((bytes, call) => bytes + call.bytes, 0),
      0,
    ),
  Seconds: (run: GradedRun) => run.seconds,
};

const now = await load(label);
const earlier = before ? await load(before) : [];
const shared = new Set(earlier.map((run) => run.scenario));
const compared = before ? now.filter((run) => shared.has(run.scenario)) : now;
const kept = new Set(compared.map((run) => run.scenario));
const base = earlier.filter((run) => kept.has(run.scenario));
const models = [...new Set(compared.map((run) => run.model))].sort();
// SAFETY: Object.keys reads the statically defined metrics above.
const names = Object.keys(metrics) as (keyof typeof metrics)[];
const number = (value: number) => (value >= 1000 ? Math.round(value).toString() : value.toFixed(1));

console.log(`# ${label}${before ? ` against ${before}` : ""}: ${kept.size} scenarios\n`);
console.log(`| Model | ${names.join(" | ")} |\n|---|${names.map(() => "---").join("|")}|`);
for (const model of [...models, "all"]) {
  const pick = (runs: GradedRun[]) =>
    model === "all" ? runs : runs.filter((run) => run.model === model);
  const cells = names.map((name) => {
    const value = mean(pick(compared).map(metrics[name]));
    if (!before) return number(value);
    const old = mean(pick(base).map(metrics[name]));
    const change = old ? ((value - old) / old) * 100 : 0;
    const shown = name === "Success %" ? `${(value - old).toFixed(0)}pt` : `${change.toFixed(0)}%`;
    return `${number(value)} (${change >= 0 && !shown.startsWith("-") ? "+" : ""}${shown})`;
  });
  console.log(`| ${model} | ${cells.join(" | ")} |`);
}
