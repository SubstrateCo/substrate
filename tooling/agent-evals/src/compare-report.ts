import { comparisonCaveat, mean, usageTotals, type GradedRun } from "./report.ts";

const turns = (run: GradedRun) => run.record.turns;
const metrics = {
  "Success %": (run: GradedRun) => (run.success ? 100 : 0),
  Calls: (run: GradedRun) => run.calls,
  "Failed calls": (run: GradedRun) => run.errors,
  Questions: (run: GradedRun) => run.questions,
  "Context tokens": (run: GradedRun) =>
    turns(run).length && turns(run).every((turn) => turn.usage?.contextUsed !== undefined)
      ? Math.max(...turns(run).map((turn) => turn.usage!.contextUsed!))
      : null,
  "Input tokens": (run: GradedRun) =>
    usageTotals(turns(run).flatMap((turn) => turn.attemptUsages ?? [turn.usage])).inputTokens,
  "Output tokens": (run: GradedRun) =>
    usageTotals(turns(run).flatMap((turn) => turn.attemptUsages ?? [turn.usage])).outputTokens,
  "Result bytes": (run: GradedRun) =>
    turns(run).reduce(
      (sum, turn) => sum + turn.calls.reduce((bytes, call) => bytes + call.bytes, 0),
      0,
    ),
  Seconds: (run: GradedRun) => run.seconds,
};

/** Compare only exact model/scenario pairs present in both populations. */
export function comparisonMarkdown(
  label: string,
  now: GradedRun[],
  before?: { label: string; runs: GradedRun[] },
) {
  const matches = (one: GradedRun, other: GradedRun) =>
    one.model === other.model && one.scenario === other.scenario;
  const compared = before
    ? now.filter((run) => before.runs.some((prior) => matches(run, prior)))
    : now;
  const base = before?.runs.filter((prior) => compared.some((run) => matches(run, prior))) ?? [];
  const models = [...new Set(compared.map((run) => run.model))].sort();
  // SAFETY: Object.keys reads the statically defined metrics above.
  const names = Object.keys(metrics) as (keyof typeof metrics)[];
  const number = (value: number) =>
    value >= 1000 ? Math.round(value).toString() : value.toFixed(1);
  const lines = [
    `# ${label}${before ? ` against ${before.label}` : ""}: ${new Set(compared.map((run) => run.scenario)).size} scenarios`,
    "",
  ];
  if (before) {
    lines.push(
      comparisonCaveat,
      "",
      `${compared.length} current runs and ${base.length} baseline runs on matching model/scenario pairs. Excluded ${now.length - compared.length} current and ${before.runs.length - base.length} baseline runs without a matching pair.`,
      "",
    );
  }
  if (!compared.length) return `${lines.join("\n")}\nNo comparable runs.\n`;
  lines.push(`| Model | ${names.join(" | ")} |`, `|---|${names.map(() => "---").join("|")}|`);
  for (const model of [...models, "all"]) {
    const pick = (runs: GradedRun[]) =>
      model === "all" ? runs : runs.filter((run) => run.model === model);
    const cells = names.map((name) => {
      const values = pick(compared).map(metrics[name]);
      if (values.some((value) => value === null)) return "unknown";
      const value = mean(values.filter((entry): entry is number => entry !== null));
      if (!before) return number(value);
      const baseline = pick(base);
      if (!baseline.length) return `${number(value)} (no baseline)`;
      const oldValues = baseline.map(metrics[name]);
      if (oldValues.some((value) => value === null)) return `${number(value)} (baseline unknown)`;
      const old = mean(oldValues.filter((entry): entry is number => entry !== null));
      if (name !== "Success %" && old === 0)
        return `${number(value)} (${value === 0 ? "=" : "n/a: baseline 0"})`;
      const change = name === "Success %" ? value - old : ((value - old) / old) * 100;
      return `${number(value)} (${change >= 0 ? "+" : ""}${change.toFixed(0)}${name === "Success %" ? "pt" : "%"})`;
    });
    lines.push(`| ${model} | ${cells.join(" | ")} |`);
  }
  return `${lines.join("\n")}\n`;
}
