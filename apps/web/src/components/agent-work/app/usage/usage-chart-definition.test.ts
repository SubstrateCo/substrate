import type { UsageRow } from "@substrate/contracts/agent-work/desktop";

import { createChartRuntime } from "@tanstack/charts/runtime";
import { defaultChartTheme } from "@tanstack/charts/scene";

import {
  formatUsageBucket,
  isolatedUsagePoints,
  usageChartDefinition,
  usageChartRows,
  usageUsesLines,
} from "./usage-chart-definition";
import { summarizeUsage, type UsageDays, type UsageMode } from "./usage-summary";
import { formatDateTime, formatShortDate } from "@/lib/format/date";
import { describe, expect, test } from "bun:test";

const row = (overrides: Partial<UsageRow> = {}): UsageRow => ({
  bucket: 1000,
  userAgentId: "agent",
  harness: "opencode",
  model: "model-a",
  turns: 1,
  pricedTurns: 1,
  costUsd: 0.25,
  tokens: 100,
  input: 80,
  output: 20,
  cacheRead: 40,
  cacheWrite: 10,
  reasoning: 5,
  ...overrides,
});

describe("usage chart presentation", () => {
  test.each([
    [1, "costUsd", 2, false],
    [7, "tokens", 2, false],
    [30, "costUsd", 2, true],
    [90, "tokens", 5, true],
    [30, "turns", 2, false],
    [90, "turns", 2, false],
    [30, "tokens", 6, false],
    [90, "costUsd", 6, false],
  ] satisfies [UsageDays, UsageMode, number, boolean][])(
    "%d-day %s with %d models selects lines: %s",
    (days, mode, count, expected) => {
      expect(usageUsesLines(days, mode, count)).toBe(expected);
    },
  );

  test("trend data leaves unknown days as gaps and empty days as zero, with isolated points visible", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000, 2000, 3000, 4000, 5000],
        rows: [
          row(),
          row({ bucket: 2000, tokens: null }),
          row({ bucket: 4000, tokens: null }),
          row({ bucket: 5000 }),
        ],
      },
      {},
    );
    const rows = usageChartRows(summary.buckets, summary.models, "tokens");
    expect(rows.map((entry) => entry.trendValue)).toEqual([100, null, 0, null, 100]);
    expect([...isolatedUsagePoints(rows)]).toEqual([rows[0]!.id, rows[2]!.id, rows[4]!.id]);
  });

  test("connected trend segments do not get a marker on every day", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000, 2000, 3000],
        rows: [row(), row({ bucket: 2000 }), row({ bucket: 3000 })],
      },
      {},
    );
    expect(
      isolatedUsagePoints(usageChartRows(summary.buckets, summary.models, "tokens")).size,
    ).toBe(0);
  });

  test("incomplete cost and token subtotals cannot form a misleading exact trend", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000],
        rows: [row(), row({ tokens: null, pricedTurns: 0, costUsd: 0 })],
      },
      {},
    );
    const costs = usageChartRows(summary.buckets, summary.models, "costUsd");
    const tokens = usageChartRows(summary.buckets, summary.models, "tokens");
    expect(costs[0]).toMatchObject({ value: 0.25, trendValue: null, detail: undefined });
    expect(tokens[0]).toMatchObject({ value: 100, trendValue: null, label: "≥ 100" });
  });

  test("a fully unknown trend day remains inspectable and its shared tooltip does not invent zeros", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000, 2000],
        rows: [
          row(),
          row({ model: "model-b" }),
          row({ bucket: 2000, tokens: null }),
          row({ bucket: 2000, model: "model-b", tokens: null }),
        ],
      },
      {},
    );
    const definition = usageChartDefinition(summary.buckets, summary.models, "tokens", 30);
    const runtime = createChartRuntime<ReturnType<typeof usageChartRows>[number], number, number>();
    const scene = runtime.render(definition, { width: 640, height: 224 });
    runtime.destroy();
    const points = scene.points.filter((point) => point.datum.bucket === 2000);
    expect(new Set(points.map((point) => point.datum.model))).toEqual(
      new Set(["model-a", "model-b"]),
    );
    const content = definition.tooltip.content(points, {
      primaryPoint: points[0],
      pinned: false,
      xLabel: "",
      yLabel: "",
      formatX: String,
      formatY: String,
    });
    expect(content.rows.map(({ label, value }) => ({ label, value }))).toEqual([
      { label: "model-a", value: "—" },
      { label: "model-b", value: "—" },
    ]);
  });

  test("daily tooltip headings name the day without an irrelevant midnight time", () => {
    const bucket = new Date(2026, 11, 25, 0).getTime();
    expect(formatUsageBucket(bucket, 7)).toBe(formatShortDate(bucket));
    expect(formatUsageBucket(bucket, 1)).toBe(formatDateTime(bucket));
  });

  test("retains empty periods and distinguishes missing counters from zero in chart details", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000, 2000],
        rows: [row({ tokens: null })],
      },
      {},
    );
    const rows = usageChartRows(summary.buckets, summary.models, "tokens");
    expect(rows.map(({ bucket, label }) => ({ bucket, label }))).toEqual([
      { bucket: 1000, label: "—" },
      { bucket: 2000, label: "0" },
    ]);
  });

  test("uses reported token totals without adding cache or reasoning and flags incomplete subtotals", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000],
        rows: [row(), row({ tokens: null })],
      },
      {},
    );
    expect(usageChartRows(summary.buckets, summary.models, "tokens")[0]).toMatchObject({
      value: 100,
      label: "≥ 100",
      detail: "Known tokens only",
    });
  });

  test("keeps model identities stable across metric changes without pricing warnings", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000],
        rows: [row(), row({ costUsd: 0, pricedTurns: 0 })],
      },
      {},
    );
    const costs = usageChartRows(summary.buckets, summary.models, "costUsd");
    const turns = usageChartRows(summary.buckets, summary.models, "turns");
    expect(costs[0]).toMatchObject({ value: 0.25, label: "$0.25", detail: undefined });
    expect(turns[0]).toMatchObject({ id: costs[0]!.id, value: 2, label: "2" });
  });

  test("unavailable prices use an em dash without a pricing warning", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000],
        rows: [row({ costUsd: 0, pricedTurns: 0 })],
      },
      {},
    );
    expect(usageChartRows(summary.buckets, summary.models, "costUsd")[0]).toMatchObject({
      label: "—",
      detail: undefined,
    });
  });

  test("configures all seven desktop labels and first/middle/last mobile labels at actual buckets", () => {
    const buckets = Array.from({ length: 7 }, (_, index) => index * 86_400_000);
    const summary = summarizeUsage({ buckets, rows: [row({ bucket: buckets[0]! })] }, {});
    const definition = usageChartDefinition(summary.buckets, summary.models, "turns", 7);
    const compact = definition.chart({ width: 360, height: 224, defaultTheme: defaultChartTheme });
    const wide = definition.chart({ width: 1000, height: 224, defaultTheme: defaultChartTheme });
    expect(compact.scales.x.axis.ticks.values).toEqual([buckets[0]!, buckets[3]!, buckets[6]!]);
    expect(wide.scales.x.axis.ticks.values).toEqual(buckets);
  });

  test.each([1, 30, 90] satisfies UsageDays[])(
    "bounds label density without dropping %d-day chart buckets",
    (days) => {
      const buckets = Array.from(
        { length: days === 1 ? 24 : days },
        (_, index) => index * 3_600_000,
      );
      const summary = summarizeUsage({ buckets, rows: [row({ bucket: buckets[0]! })] }, {});
      const definition = usageChartDefinition(summary.buckets, summary.models, "costUsd", days);
      const compact = definition.chart({
        width: 360,
        height: 224,
        defaultTheme: defaultChartTheme,
      });
      const wide = definition.chart({ width: 1000, height: 224, defaultTheme: defaultChartTheme });
      expect(compact.scales.x.axis.ticks.values).toHaveLength(3);
      expect(wide.scales.x.axis.ticks.values).toHaveLength(5);
      expect(
        usageChartRows(summary.buckets, summary.models, "costUsd").map((entry) => entry.bucket),
      ).toEqual(buckets);
    },
  );
});
