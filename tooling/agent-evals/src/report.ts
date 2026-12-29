import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { Usage } from "@substrate/contracts/harness-runtime";

import { observeBatches, type BatchObservation } from "./batch-metrics.ts";
import type { RunRecord } from "./runner.ts";
import type { Check, Scenario } from "./scenario.ts";

export interface GradedRun {
  scenario: string;
  model: string;
  harness?: RunRecord["harness"];
  modelId?: string;
  success: boolean;
  checks: Check[];
  calls: number;
  errors: number;
  rejected?: number;
  nativeCalls: number;
  permissionPrompts: number;
  questions: number;
  efficiency: number;
  inputTokens: number | null;
  outputTokens: number | null;
  usageCoverage?: { attempts: number; input: number; output: number };
  seconds: number;
  error?: string;
  record: RunRecord;
  batches?: BatchObservation[];
}

/** Missing counters stay unknown. Input already includes cache reads and writes. */
export function usageTotals(usages: readonly (Usage | undefined)[]) {
  type TokenCounter = "inputTokens" | "outputTokens";
  const count = (key: TokenCounter) =>
    usages.filter(
      (usage) => usage?.[key] !== undefined && Number.isFinite(usage[key]) && usage[key]! >= 0,
    );
  const total = (key: TokenCounter) => {
    const known = count(key);
    return known.length === usages.length && known.length
      ? known.reduce((sum, usage) => sum + usage![key]!, 0)
      : null;
  };
  return {
    inputTokens: total("inputTokens"),
    outputTokens: total("outputTokens"),
    usageCoverage: {
      attempts: usages.length,
      input: count("inputTokens").length,
      output: count("outputTokens").length,
    },
  };
}

export function grade(scenario: Scenario, record: RunRecord, checks: Check[]): GradedRun {
  const calls = record.turns.flatMap((turn) => turn.calls);
  const native = record.turns.reduce((sum, turn) => sum + turn.nativeItems.length, 0);
  const failed = calls.filter((call) => !call.ok && call.code !== "APPROVAL_PENDING").length;
  const pending = calls.filter((call) => call.code === "APPROVAL_PENDING").length;
  const unresolved = calls.filter(
    (call) => call.code === "APPROVAL_PENDING" && call.approved === undefined,
  );
  if (unresolved.length || scenario.pendingTool) {
    checks = [
      ...checks,
      {
        name: "leaves only the requested proposal outstanding",
        pass:
          !!scenario.pendingTool &&
          unresolved.length === 1 &&
          unresolved[0]?.tool === scenario.pendingTool,
        detail: unresolved.map((call) => call.tool).join(", "),
      },
    ];
  }
  const sum = (pick: (turn: RunRecord["turns"][number]) => number) =>
    record.turns.reduce((total, turn) => total + pick(turn), 0);
  const graded: GradedRun = {
    scenario: scenario.id,
    model: record.model,
    harness: record.harness,
    modelId: record.modelId,
    success:
      !record.error &&
      checks.some((entry) => entry.applicable !== false) &&
      checks.filter((entry) => entry.applicable !== false).every((entry) => entry.pass),
    checks,
    calls: calls.length,
    errors: failed,
    rejected: Math.max(0, sum((turn) => turn.nativeFailed.length) - failed - pending),
    nativeCalls: Math.max(0, native - calls.length),
    permissionPrompts: sum((turn) => turn.permissionPrompts.length),
    questions: record.questions.length,
    efficiency: Math.min(1, scenario.budget / Math.max(1, calls.length)),
    ...usageTotals(record.turns.flatMap((turn) => turn.attemptUsages ?? [turn.usage])),
    seconds: Math.round(sum((turn) => turn.ms) / 1000),
    record,
    batches: observeBatches(record),
  };
  if (record.error) graded.error = record.error.split("\n").at(0);
  return graded;
}

export const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

export const comparisonCaveat =
  "**Comparison limitation:** Matching model/scenario IDs do not verify unchanged instructions, policy, or grading. Deltas are valid only when those are unchanged. Rerun the baseline after changes, including approval-policy alignment; old results are not directly comparable.";

export function checkRate(checks: readonly Check[]): number | null {
  const applicable = checks.filter((entry) => entry.applicable !== false);
  return applicable.length
    ? applicable.filter((entry) => entry.pass).length / applicable.length
    : null;
}

export function percent(value: number | null, decimals = 1) {
  if (value === null) return "–";
  const scaled = value * 100;
  if (decimals === 0) return `${Math.round(scaled)}%`;
  return `${value === 0 || value === 1 ? scaled : scaled.toFixed(decimals)}%`;
}

export function failedToolCalls(runs: readonly Pick<GradedRun, "record">[]): [string, number][] {
  const failed = new Map<string, number>();
  for (const run of runs)
    for (const turn of run.record.turns)
      for (const call of turn.calls)
        if (!call.ok && call.code !== "APPROVAL_PENDING") {
          const key = `${call.tool} ${call.code}: ${call.message ?? ""}`.slice(0, 200);
          failed.set(key, (failed.get(key) ?? 0) + 1);
        }
  return [...failed].sort((a, b) => b[1] - a[1]);
}

export function usageMarkdown(runs: readonly GradedRun[]) {
  const lines = [
    "## Token usage",
    "",
    "Input includes cache reads and writes. Unknown means at least one invocation lacks a counter; recovery invocations count separately. Coverage is measured invocations / recorded invocations.",
    "",
    "| Scenario / model | Input tokens | Output tokens | Input coverage | Output coverage |",
    "|---|---|---|---|---|",
  ];
  for (const run of runs) {
    const usage = usageTotals(
      run.record.turns.flatMap((turn) => turn.attemptUsages ?? [turn.usage]),
    );
    const coverage = usage.usageCoverage;
    lines.push(
      `| ${run.scenario} / ${run.model} | ${usage.inputTokens ?? "unknown"} | ${usage.outputTokens ?? "unknown"} | ${coverage.input}/${coverage.attempts} | ${coverage.output}/${coverage.attempts} |`,
    );
  }
  return lines;
}

const fixed = (value: number) => value.toFixed(1);

export interface ModelSummary {
  model: string;
  runs: number;
  success: number;
  checks: number | null;
  passedChecks: number;
  applicableChecks: number;
  calls: number;
  errors: number;
  rejected: number;
  nativeCalls: number;
  questions: number;
  efficiency: number;
  seconds: number;
}

/** A later pass never erases an earlier failure in a repeated batch. */
export function repeatReliability(
  runs: readonly Pick<GradedRun, "model" | "scenario" | "success">[],
) {
  return [...new Set(runs.map((run) => run.model))].map((model) => {
    const of = runs.filter((run) => run.model === model);
    const groups = [...new Set(of.map((run) => run.scenario))].map((scenario) =>
      of.filter((run) => run.scenario === scenario),
    );
    const repeated = groups.filter((group) => group.length > 1);
    return {
      model,
      repeated: repeated.length,
      allPassed: repeated.filter((group) => group.every((run) => run.success)).length,
      mixed: repeated.filter(
        (group) => group.some((run) => run.success) && group.some((run) => !run.success),
      ).length,
      allFailed: repeated.filter((group) => group.every((run) => !run.success)).length,
      single: groups.filter((group) => group.length === 1).length,
    };
  });
}

export function summarize(runs: GradedRun[]): ModelSummary[] {
  const models = [...new Set(runs.map((run) => run.model))];
  const row = (model: string, of: GradedRun[]): ModelSummary => ({
    model,
    runs: of.length,
    success: mean(of.map((run) => (run.success ? 1 : 0))),
    checks: checkRate(of.flatMap((run) => run.checks)),
    passedChecks: of
      .flatMap((run) => run.checks)
      .filter((entry) => entry.applicable !== false && entry.pass).length,
    applicableChecks: of.flatMap((run) => run.checks).filter((entry) => entry.applicable !== false)
      .length,
    calls: mean(of.map((run) => run.calls)),
    errors: mean(of.map((run) => run.errors)),
    rejected: mean(of.map((run) => run.rejected ?? 0)),
    nativeCalls: mean(of.map((run) => run.nativeCalls)),
    questions: mean(of.map((run) => run.questions)),
    efficiency: mean(of.map((run) => run.efficiency)),
    seconds: mean(of.map((run) => run.seconds)),
  });
  return [
    ...models.map((model) =>
      row(
        model,
        runs.filter((run) => run.model === model),
      ),
    ),
    row("all", runs),
  ];
}

export function markdown(label: string, runs: GradedRun[], previous?: GradedRun[]) {
  const lines = [`# Agent evals: ${label}`, ""];
  if (previous) lines.push(comparisonCaveat, "");
  const compared = previous
    ? runs.filter((run) =>
        previous.some((prior) => prior.scenario === run.scenario && prior.model === run.model),
      )
    : runs;
  const baseline = previous
    ? summarize(
        previous.filter((prior) =>
          compared.some((run) => run.scenario === prior.scenario && run.model === prior.model),
        ),
      )
    : [];
  const added = runs.filter((run) => !compared.includes(run));
  const delta = (
    model: string,
    key: "success" | "calls" | "errors" | "efficiency",
    now: number,
  ) => {
    const before = baseline.find((entry) => entry.model === model)?.[key];
    if (before === undefined) return "";
    const change = now - before;
    if (Math.abs(change) < 0.005) return " (=)";
    const sign = change > 0 ? "+" : "";
    return key === "success" || key === "efficiency"
      ? ` (${sign}${Math.round(change * 100)}pt)`
      : ` (${sign}${fixed(change)})`;
  };
  const table = (of: GradedRun[], change: typeof delta) => {
    lines.push(
      "| Model | Runs | Success | Checks passed | Tool calls | Failed calls | Rejected input | Harness tool calls | Questions | Efficiency | Seconds |",
      "|---|---|---|---|---|---|---|---|---|---|---|",
    );
    for (const entry of summarize(of))
      lines.push(
        `| ${entry.model} | ${entry.runs} | ${percent(entry.success)}${change(entry.model, "success", entry.success)} | ${percent(entry.checks)} (${entry.passedChecks}/${entry.applicableChecks}) | ${fixed(entry.calls)}${change(entry.model, "calls", entry.calls)} | ${fixed(entry.errors)}${change(entry.model, "errors", entry.errors)} | ${fixed(entry.rejected)} | ${fixed(entry.nativeCalls)} | ${fixed(entry.questions)} | ${percent(entry.efficiency)}${change(entry.model, "efficiency", entry.efficiency)} | ${Math.round(entry.seconds)} |`,
      );
  };
  table(compared, delta);
  if (added.length) {
    lines.push("", "### New scenarios, first measurement", "");
    table(added, () => "");
  }
  const reliability = repeatReliability(runs);
  if (reliability.some((entry) => entry.repeated > 0)) {
    lines.push(
      "",
      "## Repeat reliability",
      "",
      "Every recorded repeat counts. Mixed outcomes remain failures of reliability; a later pass does not erase them. Single-run scenarios are not reliability measurements.",
      "",
      "| Model | Repeated scenarios | All repeats passed | Mixed outcomes | All repeats failed | Single-run scenarios |",
      "|---|---|---|---|---|---|",
    );
    for (const entry of reliability)
      lines.push(
        `| ${entry.model} | ${entry.repeated} | ${entry.allPassed} | ${entry.mixed} | ${entry.allFailed} | ${entry.single} |`,
      );
  }
  const models = [...new Set(runs.map((run) => run.model))];
  const scenarios = [...new Set(runs.map((run) => run.scenario))];
  lines.push(
    "",
    "## By scenario",
    "",
    `| Scenario | ${models.join(" | ")} |`,
    `|---|${models.map(() => "---").join("|")}|`,
  );
  for (const scenario of scenarios) {
    const cells = models.map((model) => {
      const of = runs.filter((run) => run.scenario === scenario && run.model === model);
      if (!of.length) return "";
      const passed = of.filter((run) => run.success).length;
      return `${passed}/${of.length} · ${fixed(mean(of.map((run) => run.calls)))} calls · ${fixed(mean(of.map((run) => run.errors)))} err`;
    });
    lines.push(`| ${scenario} | ${cells.join(" | ")} |`);
  }
  const refusals = runs.filter(
    (entry) =>
      entry.success &&
      entry.record.turns.some((turn) =>
        turn.calls.some(
          (call) => !call.ok && call.message?.includes("outside the current instruction"),
        ),
      ),
  );
  if (refusals.length) {
    lines.push(
      "",
      "## Passing runs with policy refusals",
      "",
      "These runs include a denied operation. A pass can mean the agent explained the restriction correctly.",
      "",
    );
    for (const entry of refusals) lines.push(`- ${entry.scenario} / ${entry.model}`);
  }
  lines.push("", ...usageMarkdown(runs), "", "## Failures", "");
  for (const run of runs.filter((entry) => !entry.success)) {
    lines.push(`- **${run.scenario} / ${run.model}**${run.error ? `: ${run.error}` : ""}`);
    for (const entry of run.checks.filter(
      (candidate) => candidate.applicable !== false && !candidate.pass,
    ))
      lines.push(
        `  - ${entry.name}${entry.detail ? `: \`${entry.detail.replaceAll("\n", " ").slice(0, 300)}\`` : ""}`,
      );
  }
  const inapplicable = runs.flatMap((run) =>
    run.checks.filter((entry) => entry.applicable === false).map((entry) => ({ run, entry })),
  );
  if (inapplicable.length) {
    lines.push("", "## Inapplicable checks (excluded from scores)", "");
    for (const { run, entry } of inapplicable)
      lines.push(`- ${run.scenario} / ${run.model}: N/A: ${entry.name}`);
  }
  lines.push("", "## Failed tool calls", "");
  for (const [key, count] of failedToolCalls(runs)) lines.push(`- ${count}× ${key}`);
  const used = new Map<string, number>();
  for (const run of runs)
    for (const turn of run.record.turns)
      for (const call of turn.calls) used.set(call.tool, (used.get(call.tool) ?? 0) + 1);
  lines.push("", "## Tool use", "");
  lines.push(
    [...used]
      .sort((a, b) => b[1] - a[1])
      .map(([tool, count]) => `${tool} ${count}`)
      .join(", "),
  );
  const batches = runs.flatMap((run) =>
    (run.batches ?? observeBatches(run.record)).map((batch) => ({ ...batch, run })),
  );
  if (batches.length) {
    lines.push(
      "",
      "## Observed tool batches",
      "",
      "Counts use the tool registry and recorded inputs, including reads, failed attempts and pending approvals. Shared patches count their target rows or recordIds. Unknown sizes are shown as unknown. Executed means success or approved execution, not independently verified persisted effects. Tool time excludes approval wait and approval execution. These are not database-write, transaction, or wire-traffic measurements.",
      "",
      "| Scenario / model | Tool | Attempt sizes | Executed calls | Pending calls | Tool milliseconds |",
      "|---|---|---|---|---|---|",
    );
    for (const run of runs) {
      const observed = batches.filter((batch) => batch.run === run);
      for (const tool of new Set(observed.map((batch) => batch.tool))) {
        const of = observed.filter((batch) => batch.tool === tool);
        lines.push(
          `| ${run.scenario} / ${run.model} | ${tool} | ${of.map((batch) => batch.requestedItems ?? "unknown").join(", ")} | ${of.filter((batch) => batch.executed).length} | ${of.filter((batch) => batch.pending).length} | ${of.reduce((sum, batch) => sum + batch.milliseconds, 0)} |`,
        );
      }
    }
  }
  const worked = new Set(
    runs.flatMap((run) =>
      run.record.turns.flatMap((turn) =>
        turn.calls
          .filter((call) => call.ok || call.code === "APPROVAL_PENDING")
          .map((call) => call.tool),
      ),
    ),
  );
  const unused = Object.keys(mcpTools).filter((tool) => !worked.has(tool));
  lines.push(
    "",
    "## Tools no run called with success",
    "",
    "A tool listed after a run of every scenario has no eval. A run of a few scenarios lists most tools.",
    "",
    unused.join(", ") || "None.",
  );
  return `${lines.join("\n")}\n`;
}
