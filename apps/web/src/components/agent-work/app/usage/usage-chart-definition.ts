import { barY } from "@tanstack/charts/bar";
import { crosshair } from "@tanstack/charts/crosshair";
import { dot } from "@tanstack/charts/dot";
import { lineY } from "@tanstack/charts/line";
import { ruleY } from "@tanstack/charts/rule";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { defineChart } from "@tanstack/charts/scene";
import { stack } from "@tanstack/charts/stack";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";
import type { ChartPoint, ChartTooltipContentContext } from "@tanstack/charts/types/core";

import {
  formatCost,
  formatCount,
  metricLabel,
  type ModelUsage,
  type UsageBucket,
  type UsageDays,
  type UsageMode,
} from "./usage-summary";
import { formatDateTime, formatShortDate } from "@/lib/format/date";

const hour = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function usageChartRows(buckets: UsageBucket[], models: ModelUsage[], mode: UsageMode) {
  return buckets.flatMap((bucket) =>
    models.map((model) => {
      const totals = bucket.models.get(model.id);
      let label = mode === "costUsd" ? formatCost(0) : "0";
      if (totals) label = metricLabel(totals, mode);
      const incomplete = mode === "tokens" && totals?.incomplete.tokens;
      let trendValue: number | null = totals?.[mode] ?? 0;
      if (totals && totals[mode] === null) trendValue = null;
      if (incomplete) trendValue = null;
      if (mode === "costUsd" && totals && totals.pricedTurns < totals.turns) trendValue = null;
      let detail: string | undefined;
      if (incomplete && totals.tokens !== null) detail = "Known tokens only";
      return {
        id: `${bucket.bucket}:${model.id}`,
        bucket: bucket.bucket,
        modelId: model.id,
        model: model.model,
        color: model.color,
        value: totals?.[mode] ?? 0,
        trendValue,
        label,
        detail,
      };
    }),
  );
}

type UsageChartRow = ReturnType<typeof usageChartRows>[number];

export function usageUsesLines(days: UsageDays, mode: UsageMode, modelCount: number) {
  return days >= 30 && mode !== "turns" && modelCount <= 5;
}

export function isolatedUsagePoints(rows: UsageChartRow[]) {
  const series = new Map<string, UsageChartRow[]>();
  for (const row of rows) {
    const group = series.get(row.modelId) ?? [];
    group.push(row);
    series.set(row.modelId, group);
  }
  const isolated = new Set<string>();
  for (const group of series.values()) {
    group.forEach((row, index) => {
      const previous = group[index - 1]?.trendValue ?? null;
      const next = group[index + 1]?.trendValue ?? null;
      if (row.trendValue !== null && previous === null && next === null) isolated.add(row.id);
    });
  }
  return isolated;
}

function usageChartTooltip(
  points: readonly ChartPoint<UsageChartRow, number, number>[],
  context: ChartTooltipContentContext,
  days: UsageDays,
  rows: UsageChartRow[],
) {
  const bucket = points.at(0)?.datum.bucket;
  const primary = points.find((point) => point === context.primaryPoint)?.datum.id;
  return {
    title: bucket === undefined ? "" : formatUsageBucket(bucket, days),
    rows: rows.flatMap((row) =>
      row.bucket !== bucket
        ? []
        : [
            {
              label: row.model,
              value: row.label,
              color: row.color,
              active: row.id === primary,
            },
            ...(row.detail ? [{ label: row.detail, value: "" }] : []),
          ],
    ),
  };
}

export function formatUsageBucket(bucket: number, days: UsageDays) {
  return days === 1 ? formatDateTime(bucket) : formatShortDate(bucket);
}

function usageChartTicks(buckets: UsageBucket[], days: UsageDays, compact: boolean) {
  const count = Math.min(compact ? 3 : 5, buckets.length);
  if (days === 7 && !compact) return buckets.map((bucket) => bucket.bucket);
  const inset = days === 7 ? 0 : 0.1;
  const indices = new Set(
    Array.from({ length: count }, (_, index) =>
      Math.round(
        (buckets.length - 1) * (inset + ((1 - inset * 2) * index) / Math.max(1, count - 1)),
      ),
    ),
  );
  return [...indices].map((index) => buckets[index]!.bucket);
}

export function usageChartDefinition(
  buckets: UsageBucket[],
  models: ModelUsage[],
  mode: UsageMode,
  days: UsageDays,
) {
  const rows = usageChartRows(buckets, models, mode);
  const modelIds = models.map((model) => model.id);
  const lines = usageUsesLines(days, mode, models.length);
  const isolated = isolatedUsagePoints(rows);
  const marks = lines
    ? [
        ruleY([0], { strokeOpacity: 0 }),
        lineY(rows, {
          id: "usage-trends",
          key: "id",
          x: "bucket",
          y: "trendValue",
          z: "modelId",
          color: "modelId",
          points: false,
        }),
        dot(rows, {
          // Zero-radius anchors keep gap days available to keyboard and touch inspection.
          id: "usage-periods",
          key: "id",
          x: "bucket",
          y: (row) => row.trendValue ?? 0,
          z: "modelId",
          color: "modelId",
          r: (row) => (isolated.has(row.id) ? 2.5 : 0),
        }),
        crosshair({ x: { stroke: "var(--muted-foreground)" }, y: false }),
      ]
    : [
        barY(rows, {
          id: "usage-by-model",
          key: "id",
          x: "bucket",
          y: "value",
          z: "modelId",
          color: "modelId",
          layout: stack({ order: modelIds }),
          maxThickness: 96,
        }),
      ];
  return defineChart({
    chart: ({ width }) => ({
      theme: {
        foreground: "var(--muted-foreground)",
        muted: "var(--muted-foreground)",
        grid: "var(--border)",
      },
      marks,
      scales: {
        x: {
          scale: scaleBand<number>()
            .domain(buckets.map((bucket) => bucket.bucket))
            .padding(days === 7 ? 0.25 : 0.15),
          axis: {
            line: false,
            ticks: {
              values: usageChartTicks(buckets, days, width < 576),
              size: 0,
              format: (value: number) => (days === 1 ? hour.format(value) : formatShortDate(value)),
            },
            tickLabels: {
              fontSize: 12,
              opacity: 1,
              anchor: "middle",
              thin: { minGap: 8, priority: "ends" },
            },
          },
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: { stroke: "var(--border)", strokeOpacity: 1, strokeDasharray: "3 3" },
          axis: {
            line: false,
            ticks: {
              size: 0,
              count: 4,
              format: (value: number) => {
                if (mode === "costUsd") return formatCost(value);
                return Number.isInteger(value) ? formatCount(value) : "";
              },
            },
            tickLabels: { fontSize: 12, opacity: 1 },
          },
        },
      },
      color: { domain: modelIds, range: models.map((model) => model.color) },
    }),
    focus: "group-x",
    focusRing: !lines,
    keyboard: true,
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: {
      use: tooltip,
      portal,
      anchor: "group-center",
      placement: ["top", "right", "left", "bottom"],
      sort: "color-domain",
      content: (
        points: readonly ChartPoint<UsageChartRow, number, number>[],
        context: ChartTooltipContentContext,
      ) => usageChartTooltip(points, context, days, rows),
    },
  });
}
