import type { UsageReport, UsageRow } from "@substrate/contracts/agent-work/desktop";

import type { FilterValue } from "@/components/filters";

export type UsageFilters = FilterValue<"agent" | "harness">;
export type UsageMode = "costUsd" | "tokens" | "turns";
export type UsageDays = 1 | 7 | 30 | 90;
const tokenFields = ["tokens", "input", "output", "cacheRead", "cacheWrite", "reasoning"] as const;
type TokenField = (typeof tokenFields)[number];
export type UsageTotals = {
  turns: number;
  pricedTurns: number;
  costUsd: number;
} & Record<TokenField, number | null> & {
    incomplete: Record<TokenField, boolean>;
  };
export type ModelUsage = UsageTotals & { id: string; model: string; color: string };
export type UsageBucket = { bucket: number; models: Map<string, UsageTotals> };

export function filterUsage(rows: UsageRow[], filters: UsageFilters) {
  return rows.filter((row) =>
    (["agent", "harness"] as const).every((field) => {
      const clause = filters[field];
      if (!clause?.values.length) return true;
      const value = field === "agent" ? row.userAgentId : (row.harness ?? "");
      const matched = clause.values.includes(value);
      return clause.operator === "is not" ? !matched : matched;
    }),
  );
}

export function usageTotals(rows: UsageRow[]): UsageTotals {
  const totals: UsageTotals = {
    turns: 0,
    pricedTurns: 0,
    costUsd: 0,
    tokens: null,
    input: null,
    output: null,
    cacheRead: null,
    cacheWrite: null,
    reasoning: null,
    incomplete: {
      tokens: false,
      input: false,
      output: false,
      cacheRead: false,
      cacheWrite: false,
      reasoning: false,
    },
  };
  for (const row of rows) {
    totals.turns += row.turns;
    totals.pricedTurns += row.pricedTurns;
    totals.costUsd += row.costUsd;
    for (const field of tokenFields) {
      if (row[field] === null) totals.incomplete[field] = true;
      else totals[field] = (totals[field] ?? 0) + row[field];
    }
  }
  return totals;
}

export function cacheReadShare(totals: UsageTotals) {
  if (totals.input === null || totals.cacheRead === null || totals.input === 0) return null;
  if (totals.incomplete.input || totals.incomplete.cacheRead) return null;
  return totals.cacheRead / totals.input;
}

export function freshInput(totals: UsageTotals) {
  if (totals.input === null || totals.cacheRead === null || totals.cacheWrite === null) return null;
  if (totals.incomplete.input || totals.incomplete.cacheRead || totals.incomplete.cacheWrite)
    return null;
  return Math.max(0, totals.input - totals.cacheRead - totals.cacheWrite);
}

const modelId = (row: UsageRow) => JSON.stringify(row.model);

export function summarizeUsage(
  report: UsageReport,
  filters: UsageFilters,
  previousColors?: ReadonlyMap<string, string>,
) {
  const modelColors = new Map(previousColors);
  for (const id of [...new Set(report.rows.map(modelId))].sort()) {
    if (!modelColors.has(id)) {
      modelColors.set(id, `var(--chart-${[1, 2, 4, 3, 5][modelColors.size % 5]})`);
    }
  }
  const rows = filterUsage(report.rows, filters);
  const grouped = new Map<string, UsageRow[]>();
  for (const row of rows) {
    const id = modelId(row);
    const group = grouped.get(id) ?? [];
    group.push(row);
    grouped.set(id, group);
  }
  const models: ModelUsage[] = [...grouped].map(([id, group]) => ({
    id,
    model: group[0]!.model ?? "Unknown model",
    color: modelColors.get(id)!,
    ...usageTotals(group),
  }));
  models.sort((a, b) => b.costUsd - a.costUsd || b.turns - a.turns || a.id.localeCompare(b.id));
  const byBucket = new Map<number, Map<string, UsageRow[]>>();
  for (const row of rows) {
    const bucket = byBucket.get(row.bucket) ?? new Map<string, UsageRow[]>();
    const group = bucket.get(modelId(row)) ?? [];
    group.push(row);
    bucket.set(modelId(row), group);
    byBucket.set(row.bucket, bucket);
  }
  const buckets: UsageBucket[] = report.buckets.map((bucket) => ({
    bucket,
    models: new Map(
      [...(byBucket.get(bucket) ?? [])].map(([id, group]) => [id, usageTotals(group)]),
    ),
  }));
  return { totals: usageTotals(rows), models, buckets, modelColors };
}

export const formatCount = (value: number) =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
export const formatCost = (value: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
  }).format(value);

export function tokenLabel(totals: UsageTotals, field: TokenField) {
  const value = totals[field];
  return value === null ? "—" : `${totals.incomplete[field] ? "≥ " : ""}${formatCount(value)}`;
}

export function metricLabel(totals: UsageTotals, mode: UsageMode) {
  if (mode === "costUsd") return totals.pricedTurns ? formatCost(totals.costUsd) : "—";
  if (mode === "tokens") return tokenLabel(totals, "tokens");
  return formatCount(totals.turns);
}
