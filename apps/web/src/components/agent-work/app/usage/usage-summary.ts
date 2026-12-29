import type { UsageReport, UsageRow } from "@substrate/contracts/agent-work/desktop";
import { harnessKinds } from "@substrate/contracts/harness-runtime";

import { createElement } from "react";

import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import type { FilterValue } from "@/components/filters";
import type { OptionFilterField } from "@/components/filters/types";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { Laptop, Layers, WifiOff } from "lucide-react";

export type UsageFilters = FilterValue<"agent" | "harness" | "device">;
export type UsageMode = "costUsd" | "tokens" | "turns";
export type UsageDays = 1 | 7 | 30 | 90;
export type UsageGroupBy = "model" | "device";
export type DeviceUsageRow = UsageRow & { deviceId?: string };
export type DeviceUsageReport = { buckets: number[]; rows: DeviceUsageRow[] };
export interface UsageDeviceOption {
  deviceId: string;
  name: string;
  online: boolean;
}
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

export const harnessField: OptionFilterField<"harness"> = {
  id: "harness",
  label: "Harness",
  icon: Layers,
  kind: "option",
  multiple: true,
  pluralLabel: "harnesses",
  operators: ["is", "is not"],
  options: harnessKinds.map((harness) => ({
    value: harness,
    label: harnessLabel(harness),
    icon: createElement(HarnessIcon, { harness, compact: true }),
  })),
};

export function deviceField(
  devices: UsageDeviceOption[],
  formerIds: string[] = [],
): OptionFilterField<"device"> {
  const iconProps = { "aria-hidden": true, className: "size-3.5" };
  return {
    id: "device",
    label: "Device",
    icon: Laptop,
    kind: "option",
    multiple: true,
    pluralLabel: "devices",
    operators: ["is", "is not"],
    options: [
      ...devices.map((device) => ({
        value: device.deviceId,
        label: device.name,
        detail: device.online ? "Online" : "Offline",
        icon: createElement(device.online ? Laptop : WifiOff, iconProps),
      })),
      ...formerIds.map((id) => ({
        value: id,
        label: "Former device",
        detail: id,
        icon: createElement(Laptop, iconProps),
      })),
    ],
  };
}

export function selectUsageDevices<T extends Pick<UsageDeviceOption, "deviceId">>(
  devices: ReadonlyArray<T>,
  clause?: UsageFilters["device"],
): T[] {
  if (!clause?.values.length) return [...devices];
  return devices.filter((device) => {
    const matched = clause.values.includes(device.deviceId);
    return clause.operator === "is not" ? !matched : matched;
  });
}

export function mergeDeviceUsageReports(
  reports: ReadonlyArray<{ deviceId: string; report: UsageReport }>,
): DeviceUsageReport {
  const bucketSet = new Set<number>();
  const rows: DeviceUsageRow[] = [];
  for (const { deviceId, report } of reports) {
    for (const bucket of report.buckets) bucketSet.add(bucket);
    for (const row of report.rows) rows.push({ ...row, deviceId });
  }
  return {
    buckets: [...bucketSet].sort((a, b) => a - b),
    rows,
  };
}

function usageRowField(row: DeviceUsageRow, field: "agent" | "harness" | "device"): string {
  if (field === "agent") return row.userAgentId;
  if (field === "harness") return row.harness ?? "";
  return row.deviceId ?? "";
}

export function filterUsage(rows: DeviceUsageRow[], filters: UsageFilters) {
  return rows.filter((row) =>
    (["agent", "harness", "device"] as const).every((field) => {
      const clause = filters[field];
      if (!clause?.values.length) return true;
      const matched = clause.values.includes(usageRowField(row, field));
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

const modelId = (row: DeviceUsageRow) => JSON.stringify(row.model);
const deviceSeriesId = (row: DeviceUsageRow) => JSON.stringify(row.deviceId ?? null);

export function summarizeUsage(
  report: DeviceUsageReport,
  filters: UsageFilters,
  previousColors?: ReadonlyMap<string, string>,
  options: {
    groupBy?: UsageGroupBy;
    deviceNames?: ReadonlyMap<string, string>;
  } = {},
) {
  const groupBy = options.groupBy ?? "model";
  const seriesKey = groupBy === "device" ? deviceSeriesId : modelId;
  const seriesLabel = (row: DeviceUsageRow) =>
    groupBy === "device"
      ? ((row.deviceId && options.deviceNames?.get(row.deviceId)) ??
        row.deviceId ??
        "Unknown device")
      : (row.model ?? "Unknown model");

  const modelColors = new Map(previousColors);
  for (const id of [...new Set(report.rows.map(seriesKey))].sort()) {
    if (!modelColors.has(id)) {
      modelColors.set(id, `var(--chart-${[1, 2, 4, 3, 5][modelColors.size % 5]})`);
    }
  }
  const rows = filterUsage(report.rows, filters);
  const grouped = Map.groupBy(rows, seriesKey);
  const models: ModelUsage[] = [...grouped].map(([id, group]) => ({
    id,
    model: seriesLabel(group[0]!),
    color: modelColors.get(id)!,
    ...usageTotals(group),
  }));
  models.sort((a, b) => b.costUsd - a.costUsd || b.turns - a.turns || a.id.localeCompare(b.id));
  const byBucket = Map.groupBy(rows, (row) => row.bucket);
  const buckets: UsageBucket[] = report.buckets.map((bucket) => {
    const bySeries = Map.groupBy(byBucket.get(bucket) ?? [], seriesKey);
    return {
      bucket,
      models: new Map([...bySeries].map(([id, group]) => [id, usageTotals(group)])),
    };
  });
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
