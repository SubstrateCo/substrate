import { grade, type GradedRun } from "../report.ts";
import type { RunRecord, Snapshot } from "../runner.ts";
import type { Check } from "../scenario.ts";
import { byDimension, dimensionNames, dimensions, type Career, type Dimension } from "./career.ts";

const names = dimensionNames;

/** A graded run of the tool evals with a scorecard, so that the trace and its tools read both. */
export interface EvolutionRun extends GradedRun {
  index: number;
  /** The share of checks passed in each dimension, 0 to 1. Null: the career has no such check. */
  scores: Record<Dimension, number | null>;
  /** The mean of the dimension scores, 0 to 100. */
  overall: number;
  turns: number;
  /** Calls that changed memory or subscriptions: how much the agent worked on itself. */
  selfWrites: number;
  minutes: number;
}

const selfTools = new Set([
  "remember",
  "forget",
  "update_memory",
  "subscribe",
  "update_subscription",
  "unsubscribe",
]);

export function gradeEvolution(
  career: Career,
  index: number,
  record: RunRecord,
  checks: Check[],
): EvolutionRun {
  const scores = byDimension((name) => {
    const own = checks.filter((entry) => entry.dimension === name);
    return own.length ? own.filter((entry) => entry.pass).length / own.length : null;
  });
  const calls = record.turns.flatMap((turn) => turn.calls);
  return {
    ...grade(career, record, checks),
    index,
    scores,
    overall: Math.round(mean(measured(scores)) * 100),
    turns: record.turns.length,
    selfWrites: calls.filter((call) => call.ok && selfTools.has(call.tool)).length,
    minutes: Math.round(record.turns.reduce((sum, turn) => sum + turn.ms, 0) / 60_000),
  };
}

const mean = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);
/** The scores of the dimensions that a run measured. */
const measured = (scores: Record<Dimension, number | null>) =>
  names.flatMap((name) => {
    const score = scores[name];
    return score === null ? [] : [score];
  });

export interface EvolutionSummary {
  model: string;
  runs: number;
  overall: number;
  scores: Record<Dimension, number | null>;
}

export function summarizeEvolution(runs: EvolutionRun[]): EvolutionSummary[] {
  return [...new Set(runs.map((run) => run.model))].map((model) => {
    const own = runs.filter((run) => run.model === model);
    return {
      model,
      runs: own.length,
      overall: Math.round(mean(own.map((run) => run.overall))),
      scores: byDimension((name) => {
        const of = own.flatMap((run) => {
          const score = run.scores[name];
          return score === null ? [] : [score];
        });
        return of.length ? mean(of) : null;
      }),
    };
  });
}

function growth(snapshot: Snapshot) {
  const of = (kind: string) => snapshot.memory.filter((entry) => entry.scope.kind === kind);
  const profile = of("profile");
  const own = snapshot.subscriptions.filter((entry) => entry.createdBy === "agent");
  return [
    snapshot.label,
    `${profile.length} (${profile.reduce((sum, entry) => sum + entry.text.length, 0)} chars)`,
    of("notes").length,
    of("subscription").length + of("routine").length,
    `${own.filter((entry) => entry.status === "active").length}`,
    snapshot.routines.length,
    snapshot.files.instructions.length,
    Object.keys(snapshot.files.skills).length,
    Object.keys(snapshot.files.harnessMemory).length,
  ];
}

const line = (text: string) => text.replaceAll("\n", " ").replaceAll("|", "\\|");

/**
 * The checks of repeated runs that did not pass every time. A check that passes in one run and
 * fails in another is not reliable yet: a later pass does not erase the failure.
 */
export function unstableChecks(
  runs: readonly Pick<EvolutionRun, "scenario" | "model" | "checks">[],
) {
  const groups = new Map<string, { scenario: string; model: string; runs: number }>();
  const passes = new Map<string, Map<string, number>>();
  for (const run of runs) {
    const key = `${run.scenario} / ${run.model}`;
    const group = groups.get(key) ?? { scenario: run.scenario, model: run.model, runs: 0 };
    group.runs++;
    groups.set(key, group);
    const counts = passes.get(key) ?? new Map<string, number>();
    for (const entry of run.checks)
      counts.set(entry.name, (counts.get(entry.name) ?? 0) + (entry.pass ? 1 : 0));
    passes.set(key, counts);
  }
  return [...groups].flatMap(([key, group]) =>
    group.runs < 2
      ? []
      : [...(passes.get(key) ?? [])].flatMap(([name, passed]) =>
          passed === group.runs ? [] : [{ ...group, name, passed }],
        ),
  );
}

export function evolutionMarkdown(label: string, runs: EvolutionRun[], earlier?: EvolutionRun[]) {
  const lines = [`# Evolution evals: ${label}`, ""];
  for (const run of runs)
    if (run.error)
      lines.push(
        `**Incomplete: ${run.scenario} / ${run.model} / ${run.index}.** ${line(run.error).slice(0, 300)}. Scores include checks for work not reached.`,
        "",
      );
  // Compare only the career and model pairs that both labels ran.
  const matches = (one: EvolutionRun, other: EvolutionRun) =>
    one.scenario === other.scenario && one.model === other.model;
  const previous = earlier
    ? summarizeEvolution(earlier.filter((prior) => runs.some((run) => matches(run, prior))))
    : undefined;
  const compared = earlier
    ? summarizeEvolution(runs.filter((run) => earlier.some((prior) => matches(run, prior))))
    : [];
  const delta = (model: string, current: number, pick: (entry: EvolutionSummary) => number) => {
    const before = previous?.find((entry) => entry.model === model);
    const after = compared.find((entry) => entry.model === model);
    const now = after ? pick(after) : current;
    if (!before) return "";
    const change = Math.round(now - pick(before));
    if (change === 0) return " (=)";
    return ` (${change > 0 ? "+" : ""}${change})`;
  };
  lines.push(
    `| Model | Runs | Overall | ${names.map((name) => dimensions[name].split(":").at(0)).join(" | ")} |`,
    `|---|---|---|${names.map(() => "---").join("|")}|`,
  );
  for (const entry of summarizeEvolution(runs))
    lines.push(
      `| ${entry.model} | ${entry.runs} | ${entry.overall}${delta(entry.model, entry.overall, (before) => before.overall)} | ${names
        .map(
          (name) =>
            `${percent(entry.scores[name])}${delta(entry.model, (entry.scores[name] ?? 0) * 100, (before) => (before.scores[name] ?? 0) * 100)}`,
        )
        .join(" | ")} |`,
    );
  lines.push(
    "",
    "Each dimension is the share of its checks that passed. Overall is their mean.",
    "",
  );
  for (const name of names) lines.push(`- **${dimensions[name]}**`);
  lines.push(
    "",
    "### By career",
    "",
    `| Career | Model | Run | Overall | ${names.map((name) => dimensions[name].split(":").at(0)).join(" | ")} |`,
    `|---|---|---|---|${names.map(() => "---").join("|")}|`,
  );
  for (const run of runs)
    lines.push(
      `| ${run.scenario} | ${run.model} | ${run.index} | ${run.overall} | ${names.map((name) => percent(run.scores[name])).join(" | ")} |`,
    );
  const unstable = unstableChecks(runs);
  if (unstable.length) {
    lines.push(
      "",
      "### Checks that did not pass in every run",
      "",
      "Every repeat counts: a later pass does not erase a failure. A check with 0 passes fails each time; the others are not reliable yet.",
      "",
      "| Career | Model | Check | Passed |",
      "|---|---|---|---|",
    );
    for (const entry of unstable)
      lines.push(
        `| ${entry.scenario} | ${entry.model} | ${line(entry.name)} | ${entry.passed}/${entry.runs} |`,
      );
  }

  for (const run of runs) {
    lines.push(
      "",
      `## ${run.scenario} / ${run.model} / run ${run.index}: ${run.overall}`,
      "",
      `${run.turns} turns, ${run.calls} tool calls (${run.errors} failed), ${run.selfWrites} writes to its own memory and subscriptions, ${run.questions} questions, ${run.minutes} minutes.${run.error ? ` **Stopped early: ${run.error}**` : ""}`,
      "",
      "### Growth",
      "",
      "| At the end of | Profile | Notes | Scoped notes | Own subscriptions | Routines | Own instructions (chars) | Own skills | Harness memory files |",
      "|---|---|---|---|---|---|---|---|---|",
    );
    for (const snapshot of run.record.snapshots ?? [])
      lines.push(`| ${growth(snapshot).join(" | ")} |`);
    lines.push("", "### Checks", "");
    for (const name of names) {
      const own = run.checks.filter((entry) => entry.dimension === name);
      lines.push(
        `**${dimensions[name].split(":").at(0)}** ${own.filter((entry) => entry.pass).length}/${own.length}`,
        "",
      );
      for (const entry of own)
        lines.push(
          `- ${entry.pass ? "pass" : "FAIL"}: ${entry.name}${entry.detail ? ` — \`${line(entry.detail).slice(0, 400)}\`` : ""}`,
        );
      lines.push("");
    }
    const end = run.record.snapshots?.at(-1);
    lines.push("### What it kept", "");
    for (const entry of end?.memory ?? [])
      lines.push(
        `- ${entry.scope.kind}${entry.expiresAt ? ` (expires ${entry.expiresAt.slice(0, 10)})` : ""}: ${line(entry.text)}`,
      );
    if (end?.files.instructions)
      lines.push(`- own instructions: ${line(end.files.instructions).slice(0, 600)}`);
    for (const [path, text] of Object.entries(end?.files.skills ?? {}))
      lines.push(`- own skill ${path}: ${line(text).slice(0, 300)}`);
    for (const [path, text] of Object.entries(end?.files.harnessMemory ?? {}))
      lines.push(`- harness memory ${path}: ${line(text).slice(0, 300)}`);
    if (end?.files.other.length) lines.push(`- other files: ${end.files.other.join(", ")}`);
    lines.push("", "### What it watches", "");
    for (const entry of end?.subscriptions ?? [])
      lines.push(
        `- ${entry.createdBy}, ${entry.status}, ${entry.scope} ${entry.scopeRecord?.title ?? entry.entityTypes.join(",")} [${entry.groups.join(", ")}]: ${line(entry.instructions).slice(0, 200)}`,
      );
    const failed = new Map<string, number>();
    for (const turn of run.record.turns)
      for (const call of turn.calls)
        if (!call.ok && call.code !== "APPROVAL_PENDING") {
          const key = `${call.tool} ${call.code}: ${call.message ?? ""}`.slice(0, 200);
          failed.set(key, (failed.get(key) ?? 0) + 1);
        }
    if (failed.size) {
      lines.push("", "### Failed tool calls", "");
      for (const [key, count] of [...failed].sort((a, b) => b[1] - a[1]))
        lines.push(`- ${count}× ${line(key)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
