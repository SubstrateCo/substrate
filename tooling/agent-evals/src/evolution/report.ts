import {
  checkRate,
  comparisonCaveat,
  failedToolCalls,
  grade,
  mean,
  percent,
  usageMarkdown,
  type GradedRun,
} from "../report.ts";
import type { RunRecord, Snapshot } from "../runner.ts";
import type { Check } from "../scenario.ts";
import { byDimension, dimensionNames, dimensions, type Career, type Dimension } from "./career.ts";

const names = dimensionNames;

/** A graded run of the tool evals with a scorecard, so that the trace and its tools read both. */
export interface EvolutionRun extends GradedRun {
  index: number;
  /** The share of checks passed in each dimension, 0 to 1. Null: the career has no such check. */
  scores: Record<Dimension, number | null>;
  /** The mean of measured dimension scores and the Other group, 0 to 100. */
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
  "create_subscriptions",
  "update_subscriptions",
  "delete_subscriptions",
]);

export function gradeEvolution(
  career: Career,
  index: number,
  record: RunRecord,
  checks: Check[],
): EvolutionRun {
  const graded = grade(career, record, checks);
  const scores = byDimension((name) => {
    return checkRate(graded.checks.filter((entry) => entry.dimension === name));
  });
  const other = checkRate(otherChecks(graded.checks));
  const calls = record.turns.flatMap((turn) => turn.calls);
  return {
    ...graded,
    index,
    scores,
    overall: Math.round(mean([...measured(scores), ...(other === null ? [] : [other])]) * 100),
    turns: record.turns.length,
    selfWrites: calls.filter((call) => call.ok && selfTools.has(call.tool)).length,
    minutes: Math.round(record.turns.reduce((sum, turn) => sum + turn.ms, 0) / 60_000),
  };
}

const otherChecks = (checks: readonly Check[]) =>
  checks.filter((entry) => !names.some((name) => entry.dimension === name));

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
  other: number | null;
}

export function summarizeEvolution(runs: EvolutionRun[]): EvolutionSummary[] {
  return [...new Set(runs.map((run) => run.model))].map((model) => {
    const own = runs.filter((run) => run.model === model);
    const other = own.flatMap((run) => {
      const score = checkRate(otherChecks(run.checks));
      return score === null ? [] : [score];
    });
    return {
      model,
      runs: own.length,
      overall: Math.round(mean(own.map((run) => run.overall))),
      other: other.length ? mean(other) : null,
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
  const excluded = new Map<string, Map<string, number>>();
  for (const run of runs) {
    const key = `${run.scenario} / ${run.model}`;
    const group = groups.get(key) ?? { scenario: run.scenario, model: run.model, runs: 0 };
    group.runs++;
    groups.set(key, group);
    const counts = passes.get(key) ?? new Map<string, number>();
    const skipped = excluded.get(key) ?? new Map<string, number>();
    for (const entry of run.checks) {
      if (entry.applicable === false) {
        skipped.set(entry.name, (skipped.get(entry.name) ?? 0) + 1);
        continue;
      }
      counts.set(entry.name, (counts.get(entry.name) ?? 0) + (entry.pass ? 1 : 0));
    }
    passes.set(key, counts);
    excluded.set(key, skipped);
  }
  return [...groups].flatMap(([key, group]) =>
    group.runs < 2
      ? []
      : [...(passes.get(key) ?? [])].flatMap(([name, passed]) => {
          const runs = group.runs - (excluded.get(key)?.get(name) ?? 0);
          return runs < 2 || passed === runs ? [] : [{ ...group, runs, name, passed }];
        }),
  );
}

export function evolutionMarkdown(label: string, runs: EvolutionRun[], earlier?: EvolutionRun[]) {
  const lines = [`# Evolution evals: ${label}`, ""];
  if (earlier) lines.push(comparisonCaveat, "");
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
  const delta = (model: string, pick: (entry: EvolutionSummary) => number | null) => {
    const before = previous?.find((entry) => entry.model === model);
    const after = compared.find((entry) => entry.model === model);
    if (!before || !after) return "";
    const now = pick(after);
    const old = pick(before);
    if (now === null || old === null) return "";
    const change = Math.round(now - old);
    if (change === 0) return " (=)";
    return ` (${change > 0 ? "+" : ""}${change})`;
  };
  const scorePercent = (score: number | null) => (score === null ? null : score * 100);
  lines.push(
    `| Model | Runs | Overall | ${names.map((name) => dimensions[name].split(":").at(0)).join(" | ")} | Other |`,
    `|---|---|---|${names.map(() => "---").join("|")}|---|`,
  );
  for (const entry of summarizeEvolution(runs))
    lines.push(
      `| ${entry.model} | ${entry.runs} | ${entry.overall}${delta(entry.model, (before) => before.overall)} | ${names
        .map(
          (name) =>
            `${percent(entry.scores[name], 0)}${delta(entry.model, (before) => scorePercent(before.scores[name]))}`,
        )
        .join(
          " | ",
        )} | ${percent(entry.other, 0)}${delta(entry.model, (before) => scorePercent(before.other))} |`,
    );
  lines.push(
    "",
    "Each dimension is the share of its applicable checks that passed. Other includes checks without a recognized dimension. Overall is the mean of measured dimensions and Other. Inapplicable checks are excluded.",
    "",
  );
  for (const name of names) lines.push(`- **${dimensions[name]}**`);
  lines.push(
    "",
    "### By career",
    "",
    `| Career | Model | Run | Overall | ${names.map((name) => dimensions[name].split(":").at(0)).join(" | ")} | Other |`,
    `|---|---|---|---|${names.map(() => "---").join("|")}|---|`,
  );
  for (const run of runs)
    lines.push(
      `| ${run.scenario} | ${run.model} | ${run.index} | ${run.overall} | ${names.map((name) => percent(run.scores[name], 0)).join(" | ")} | ${percent(checkRate(otherChecks(run.checks)), 0)} |`,
    );
  lines.push("", ...usageMarkdown(runs), "");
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
    for (const name of [...names, "other"] as const) {
      const own =
        name === "other"
          ? otherChecks(run.checks)
          : run.checks.filter((entry) => entry.dimension === name);
      const applicable = own.filter((entry) => entry.applicable !== false);
      lines.push(
        `**${name === "other" ? "Other" : dimensions[name].split(":").at(0)}** ${applicable.filter((entry) => entry.pass).length}/${applicable.length}`,
        "",
      );
      for (const entry of own) {
        let status = entry.pass ? "pass" : "FAIL";
        if (entry.applicable === false) status = "N/A";
        lines.push(
          `- ${status}: ${entry.name}${entry.detail ? ` — \`${line(entry.detail).slice(0, 400)}\`` : ""}`,
        );
      }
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
    const failed = failedToolCalls([run]);
    if (failed.length) {
      lines.push("", "### Failed tool calls", "");
      for (const [key, count] of failed) lines.push(`- ${count}× ${line(key)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
