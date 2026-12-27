import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { createChartRuntime } from "@tanstack/charts/runtime";
import { createChartScene, defaultChartTheme } from "@tanstack/charts/scene";
import type { SceneNode } from "@tanstack/charts/types/core";

import {
  extractChartPoints,
  formatAxisNumber,
  interfaceBarChartDefinition,
  interfaceLineChartDefinition,
  interfaceSparklineDefinition,
  parseSignedMetricValue,
  resolveSeriesColor,
  responsiveXTickConfig,
  truncateAxisLabel,
  type InterfaceChartDatum,
} from "./interface-chart-definitions";
import { describe, expect, test } from "bun:test";

function metric(
  label: string,
  value: string | number,
  extraProps: Record<string, string | number | boolean> = {},
  id?: string,
): InterfaceNode {
  const props = { label, value, ...extraProps };
  return id ? { id, type: "Metric", props, children: [] } : { type: "Metric", props, children: [] };
}

function chartNode(
  type: "BarChart" | "LineChart" | "Sparkline",
  props: Record<string, string | number | boolean> = {},
  children: InterfaceNode[] = [],
): InterfaceNode {
  return { type, props, children };
}

function flattenNodes(nodes: readonly SceneNode[]): SceneNode[] {
  const out: SceneNode[] = [];
  for (const node of nodes) {
    out.push(node);
    if (node.kind === "group") {
      out.push(...flattenNodes(node.children));
    }
  }
  return out;
}

const noopSelect = () => undefined;

describe("shared interface chart rules", () => {
  test.each([interfaceBarChartDefinition, interfaceLineChartDefinition])(
    "uses fewer vertical ticks below 360px",
    (define) => {
      const points = extractChartPoints(
        chartNode("LineChart", {}, [metric("A long category name", 5), metric("Other", 10)]),
        "root",
        "var(--chart-1)",
        false,
      );
      const definition = define(points, {
        lineColor: "var(--chart-1)",
        selectedId: null,
        onSelect: noopSelect,
      });
      for (const [width, count] of [
        [359, 3],
        [360, 4],
      ] as const) {
        const spec = definition.chart({ width, height: 220, defaultTheme: defaultChartTheme });
        expect(spec.scales.y.axis.ticks.count).toBe(count);
      }
    },
  );
});

describe("interface chart data parsing and responsive helpers", () => {
  test("parses signed numbers, currency, percentages, unicode minus, and accounting negatives", () => {
    expect(parseSignedMetricValue(metric("A", 42))).toBe(42);
    expect(parseSignedMetricValue(metric("B", -18.5))).toBe(-18.5);
    expect(parseSignedMetricValue(metric("C", "-42"))).toBe(-42);
    expect(parseSignedMetricValue(metric("D", "+12.5%"))).toBe(12.5);
    expect(parseSignedMetricValue(metric("E", "−8.25"))).toBe(-8.25);
    expect(parseSignedMetricValue(metric("F", "$12,450"))).toBe(12450);
    expect(parseSignedMetricValue(metric("G", "-$1,250.50"))).toBe(-1250.5);
    expect(parseSignedMetricValue(metric("H", "($320)"))).toBe(-320);
    expect(parseSignedMetricValue(metric("I", "not-a-number"))).toBeUndefined();
  });

  test("keeps real zeros and omits unavailable observations", () => {
    const series = chartNode("LineChart", {}, [
      metric("A", ""),
      metric("B", "Unavailable"),
      { type: "Metric", props: {}, children: [] },
      metric("C", 0),
    ]);
    expect(extractChartPoints(series, "root", "currentColor", false)).toMatchObject([
      { label: "C", value: 0, index: 0 },
    ]);
  });

  test("extracts Metric children with colors, preserves duplicate labels, and rejects unsafe colors", () => {
    const node = chartNode("BarChart", { color: "chart-3" }, [
      { type: "Text", props: { text: "ignored" }, children: [] },
      metric("Q1", 10, { fill: "success" }, "q1-a"),
      metric("Q1", -5, { color: "url(https://evil.example/a)" }, "q1-b"),
      metric("Q2", "$2,500", { detail: "Up 12%" }),
    ]);

    const points = extractChartPoints(node, "root", "var(--chart-3)", true);
    expect(points).toHaveLength(3);
    expect(points[0]).toMatchObject({
      id: "q1-a",
      index: 0,
      label: "Q1",
      value: 10,
      displayValue: "10",
      color: "var(--success)",
    });
    expect(points[1]).toMatchObject({
      id: "q1-b",
      index: 1,
      label: "Q1",
      value: -5,
      displayValue: "-5",
      color: "var(--chart-3)",
    });
    expect(points[2]).toMatchObject({
      index: 2,
      label: "Q2",
      value: 2500,
      displayValue: "$2,500",
      detail: "Up 12%",
      color: "var(--chart-3)",
    });
    expect(resolveSeriesColor("none")).toBeUndefined();
    expect(resolveSeriesColor("chart-2")).toBe("var(--chart-2)");
  });

  test("formats compact signed axis numbers and truncates long labels cleanly", () => {
    expect(formatAxisNumber(0)).toBe("0");
    expect(formatAxisNumber(-0)).toBe("0");
    expect(formatAxisNumber(-25)).toBe("-25");
    expect(formatAxisNumber(12000)).toBe("12K");
    expect(formatAxisNumber(-1_500_000)).toBe("-1.5M");
    expect(truncateAxisLabel("Short", 10)).toBe("Short");
    expect(truncateAxisLabel("Enterprise Sales Team", 9)).toBe("Enterpri…");
  });

  test("bounds x-axis ticks and label lengths cleanly at 320px and 390px phone widths", () => {
    const months = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];
    const points = extractChartPoints(
      chartNode(
        "BarChart",
        {},
        months.map((m, i) => metric(m, (i + 1) * 10)),
      ),
      "root",
      "var(--chart-1)",
      true,
    );

    const phone320 = responsiveXTickConfig(points, 256);
    const phone390 = responsiveXTickConfig(points, 326);
    const desktop = responsiveXTickConfig(points, 640);

    expect(phone320.values[0]).toBe(0);
    expect(phone320.values.at(-1)).toBe(11);
    expect(phone320.values.length).toBeLessThanOrEqual(4);
    expect(phone320.maxLabelChars).toBeLessThanOrEqual(9);
    expect(phone320.fontSize).toBe(10);

    expect(phone390.values[0]).toBe(0);
    expect(phone390.values.at(-1)).toBe(11);
    expect(phone390.values.length).toBeLessThanOrEqual(6);
    expect(phone390.maxLabelChars).toBeLessThanOrEqual(11);

    expect(desktop.values.length).toBeGreaterThanOrEqual(phone390.values.length);
  });

  test.each([
    [0, []],
    [1, [0]],
    [2, [0, 1]],
    [3, [0, 2]],
    [8, [0, 7]],
  ])(
    "keeps short series and both endpoints at minimum tick capacity for %i points",
    (count, ticks) => {
      const points = extractChartPoints(
        chartNode(
          "BarChart",
          {},
          Array.from({ length: count }, (_, index) => metric("Long category label", index)),
        ),
        "root",
        "var(--chart-1)",
        false,
      );
      expect(responsiveXTickConfig(points, 120).values).toEqual(ticks);
    },
  );
});

describe("interfaceBarChartDefinition", () => {
  test("handles signed values with diverging bar geometry and zero baseline", () => {
    const points = extractChartPoints(
      chartNode("BarChart", { title: "Net flow" }, [
        metric("Mon", -12, { fill: "destructive" }, "mon"),
        metric("Tue", 18, { fill: "success" }, "tue"),
        metric("Wed", -4, { fill: "destructive" }, "wed"),
        metric("Thu", 9, { fill: "success" }, "thu"),
      ]),
      "root",
      "var(--chart-1)",
      true,
    );

    const definition = interfaceBarChartDefinition(points, {
      title: "Net flow",
      selectedId: "tue",
      onSelect: noopSelect,
    });
    const runtime = createChartRuntime<InterfaceChartDatum, number, number>();
    const scene = runtime.render(definition, { width: 320, height: 220 });
    runtime.destroy();

    expect(scene.points).toHaveLength(4);
    expect(scene.chart.width).toBeGreaterThan(0);

    const zeroY = scene.scales.y!.map(0);
    const monPoint = scene.points.find((p) => p.datum.id === "mon")!;
    const tuePoint = scene.points.find((p) => p.datum.id === "tue")!;
    expect(monPoint.y).toBeGreaterThan(zeroY);
    expect(tuePoint.y).toBeLessThan(zeroY);

    const nodes = flattenNodes(scene.nodes);
    expect(nodes.some((n) => n.key.includes("zero-baseline"))).toBe(true);
    expect(nodes.some((n) => n.key.includes("selected-bar"))).toBe(true);
  });

  test("handles all-zero bar data without a degenerate y scale", () => {
    const points = extractChartPoints(
      chartNode("BarChart", {}, [metric("A", 0), metric("B", 0)]),
      "root",
      "var(--chart-1)",
      true,
    );
    const definition = interfaceBarChartDefinition(points, {
      selectedId: null,
      onSelect: noopSelect,
    });
    const runtime = createChartRuntime<InterfaceChartDatum, number, number>();
    const scene = runtime.render(definition, { width: 256, height: 220 });
    runtime.destroy();

    expect(scene.scales.y!.domain).toEqual([0, 1]);
    expect(scene.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  test("shows full untruncated label and formatted value in tooltip content", () => {
    const points = extractChartPoints(
      chartNode("BarChart", { title: "Pipeline" }, [
        metric("Enterprise Annual Contracts", "-$12,450", { detail: "Adjusted Q4" }, "ent"),
      ]),
      "root",
      "var(--chart-1)",
      true,
    );
    const definition = interfaceBarChartDefinition(points, {
      title: "Pipeline",
      selectedId: null,
      onSelect: noopSelect,
    });
    const runtime = createChartRuntime<InterfaceChartDatum, number, number>();
    const scene = runtime.render(definition, { width: 240, height: 220 });
    runtime.destroy();

    const content = definition.tooltip.content(scene.points);
    expect(content.title).toBe("Enterprise Annual Contracts");
    expect(content.rows).toEqual([
      { label: "Pipeline", value: "-$12,450", color: "var(--chart-1)", active: true },
      { label: "Adjusted Q4", value: "" },
    ]);
  });
});

describe("interfaceLineChartDefinition", () => {
  test("renders single-point, flat, and signed-crossing line charts cleanly", () => {
    const singlePoints = extractChartPoints(
      chartNode("LineChart", { stroke: "chart-2" }, [metric("Now", 5)]),
      "root",
      "var(--chart-2)",
      false,
    );
    const singleDef = interfaceLineChartDefinition(singlePoints, {
      title: "Single",
      lineColor: "var(--chart-2)",
      selectedId: null,
      onSelect: noopSelect,
    });
    const runtime = createChartRuntime<InterfaceChartDatum, number, number>();
    const singleScene = runtime.render(singleDef, { width: 320, height: 220 });
    expect(singleScene.points).toHaveLength(1);
    expect(Number.isFinite(singleScene.points[0]!.y)).toBe(true);
    expect(flattenNodes(singleScene.nodes).some((n) => n.kind === "dot")).toBe(true);

    const signedPoints = extractChartPoints(
      chartNode("LineChart", { color: "success" }, [
        metric("Jan", -15),
        metric("Feb", -4),
        metric("Mar", 12),
        metric("Apr", 22),
      ]),
      "root",
      "var(--success)",
      false,
    );
    const signedDef = interfaceLineChartDefinition(signedPoints, {
      title: "Margin",
      lineColor: "var(--success)",
      selectedId: null,
      onSelect: noopSelect,
    });
    const signedScene = runtime.render(signedDef, { width: 260, height: 220 });
    runtime.destroy();

    expect(signedScene.points).toHaveLength(4);
    expect(flattenNodes(signedScene.nodes).some((n) => n.key.includes("zero-baseline"))).toBe(true);
    const spec = signedDef.chart({ width: 260, height: 220, defaultTheme: defaultChartTheme });
    expect(spec.scales.x.axis.ticks.values.length).toBeGreaterThanOrEqual(2);
  });
});

describe("interfaceSparklineDefinition", () => {
  test("renders compact chrome-free finance trend filling width without squashing to zero", () => {
    const points = extractChartPoints(
      chartNode(
        "Sparkline",
        { title: "Weekly sales", stroke: "chart-2" },
        [10200, 11850, 11200, 12450].map((v, i) => metric(`W${i + 1}`, v, {}, `w-${i + 1}`)),
      ),
      "root",
      "var(--chart-2)",
      false,
    );

    const definition = interfaceSparklineDefinition(points, {
      title: "Weekly sales",
      lineColor: "var(--chart-2)",
      selectedId: null,
      onSelect: noopSelect,
    });

    const scene = createChartScene(definition, { width: 280, height: 56 });
    expect(scene.height).toBe(56);
    expect(scene.chart.width).toBe(272);
    expect(scene.points).toHaveLength(4);

    // Finance range stays tight around 10200..12450 rather than forcing 0.
    const [minDomain, maxDomain] = scene.scales.y!.domain;
    expect(Number(minDomain)).toBeGreaterThan(9000);
    expect(Number(maxDomain)).toBeLessThan(13500);

    const nodes = flattenNodes(scene.nodes);
    // No axis labels or grid chrome.
    expect(nodes.filter((n) => n.kind === "label")).toHaveLength(0);
    // Thin stroke line + decorative subtle area gradient without duplicating points.
    const polyline = nodes.find((n) => n.kind === "polyline");
    expect(polyline?.style?.stroke).toBe("var(--chart-2)");
    expect(polyline?.style?.strokeWidth).toBe(1.75);
    expect(nodes.some((n) => n.kind === "area")).toBe(true);
    expect(scene.gradients).toHaveLength(1);
  });

  test("handles signed crossing sparkline with zero reference rule and single-point sparkline", () => {
    const signedPoints = extractChartPoints(
      chartNode("Sparkline", { color: "success" }, [
        metric("1", -8),
        metric("2", -2),
        metric("3", 6),
        metric("4", 11),
      ]),
      "root",
      "var(--success)",
      false,
    );
    const signedScene = createChartScene(
      interfaceSparklineDefinition(signedPoints, {
        lineColor: "var(--success)",
        selectedId: null,
        onSelect: noopSelect,
      }),
      { width: 240, height: 56 },
    );
    const signedNodes = flattenNodes(signedScene.nodes);
    expect(signedNodes.some((n) => n.key.includes("sparkline-zero"))).toBe(true);
    expect(signedNodes.some((n) => n.kind === "area")).toBe(false);
    expect(signedScene.points).toHaveLength(4);

    const singlePoints = extractChartPoints(
      chartNode("Sparkline", {}, [metric("Only", -4)]),
      "root",
      "var(--chart-1)",
      false,
    );
    const singleScene = createChartScene(
      interfaceSparklineDefinition(singlePoints, {
        lineColor: "var(--chart-1)",
        selectedId: null,
        onSelect: noopSelect,
      }),
      { width: 200, height: 56 },
    );
    expect(singleScene.points).toHaveLength(1);
    expect(Number.isFinite(singleScene.points[0]!.y)).toBe(true);
    expect(flattenNodes(singleScene.nodes).some((n) => n.kind === "dot")).toBe(true);
  });
});
