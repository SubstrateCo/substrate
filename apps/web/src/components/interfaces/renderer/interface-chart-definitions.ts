import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { areaY } from "@tanstack/charts/area";
import { barY } from "@tanstack/charts/bar";
import { crosshair } from "@tanstack/charts/crosshair";
import { dot } from "@tanstack/charts/dot";
import { controlledSignal } from "@tanstack/charts/interaction/signal";
import { lineY } from "@tanstack/charts/line";
import { decorative } from "@tanstack/charts/mark/decorative";
import { ruleY } from "@tanstack/charts/rule";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { defineChart } from "@tanstack/charts/scene";
import { keyedSelection, whenSelected } from "@tanstack/charts/selection";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";
import type { ChartPoint, ChartTheme } from "@tanstack/charts/types/core";

import type { InterfaceSelection } from "./renderer-context";
import {
  CHART_SERIES_COLORS,
  childKey,
  nodeSelectionId,
  resolveColor,
  scalarStringProp,
  stringProp,
} from "./renderer-props";
import { z } from "zod";

export type InterfaceChartDatum = {
  id: string;
  index: number;
  label: string;
  value: number;
  displayValue: string;
  detail?: string;
  color: string;
};

export type InterfaceChartSelectionHandler = (item: InterfaceSelection | null) => void;

const COMPACT_NUMBER_FORMAT = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const DECIMAL_NUMBER_FORMAT = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const ACCOUNTING_NEGATIVE_RE = /^\(\s*[^\d+-]*(\d+(?:\.\d+)?|\.\d+).*?\)$/;
const SIGNED_CURRENCY_RE = /^([+-])?\s*[$€£¥]?\s*([+-])?\s*(\d+(?:\.\d+)?|\.\d+)/;

export function resolveSeriesColor(
  value: InterfaceNode["props"][string] | undefined,
): string | undefined {
  const resolved = resolveColor(value);
  return resolved === undefined || resolved === "none" ? undefined : resolved;
}

const finiteNumberSchema = z.number();

export function parseSignedMetricValue(node: InterfaceNode): number | undefined {
  const numeric = finiteNumberSchema.safeParse(node.props.value);
  if (numeric.success) return numeric.data;
  const text = stringProp(node, "value");
  if (text === undefined) return undefined;

  const normalized = text.trim().replaceAll("\u2212", "-").replaceAll(",", "");
  if (normalized.length === 0) return undefined;

  const direct = Number.parseFloat(normalized);
  if (Number.isFinite(direct)) return direct;

  const accounting = ACCOUNTING_NEGATIVE_RE.exec(normalized);
  if (accounting?.[1]) {
    const parsed = Number.parseFloat(accounting[1]);
    if (Number.isFinite(parsed)) return -parsed;
  }

  const currency = SIGNED_CURRENCY_RE.exec(normalized);
  if (currency?.[3]) {
    const parsed = Number.parseFloat(currency[3]);
    if (Number.isFinite(parsed)) {
      const sign = currency[1] === "-" || currency[2] === "-" ? -1 : 1;
      return sign * parsed;
    }
  }

  return undefined;
}

export function extractChartPoints(
  node: InterfaceNode,
  path: string,
  defaultColor: string,
  allowChildColors: boolean,
): InterfaceChartDatum[] {
  const points: InterfaceChartDatum[] = [];
  for (let childIndex = 0; childIndex < node.children.length; childIndex++) {
    const child = node.children[childIndex];
    if (!child || child.type !== "Metric") continue;
    const key = childKey(child, path, childIndex);
    const label =
      stringProp(child, "label") ?? stringProp(child, "title") ?? `Item ${points.length + 1}`;
    const value = parseSignedMetricValue(child);
    if (value === undefined) continue;
    const displayValue = scalarStringProp(child, "value") ?? String(value);
    const detail = stringProp(child, "detail") ?? displayValue;
    const childColor = allowChildColors
      ? resolveSeriesColor(child.props.fill ?? child.props.color ?? child.props.stroke)
      : undefined;
    points.push({
      id: nodeSelectionId(child, key),
      index: points.length,
      label,
      value,
      displayValue,
      detail,
      color: childColor ?? defaultColor,
    });
  }
  return points;
}

export function formatAxisNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  const normalized = Object.is(value, -0) ? 0 : value;
  const abs = Math.abs(normalized);
  if (abs >= 1000) return COMPACT_NUMBER_FORMAT.format(normalized);
  return DECIMAL_NUMBER_FORMAT.format(normalized);
}

export function truncateAxisLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  return `${label.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export type ResponsiveXTickConfig = {
  values: number[];
  maxLabelChars: number;
  fontSize: number;
};

function maxAxisLabelChars(width: number): number {
  if (width < 300) return 9;
  if (width < 380) return 11;
  if (width < 540) return 14;
  return 18;
}

function barBandPadding(pointCount: number): number {
  if (pointCount <= 3) return 0.36;
  if (pointCount <= 6) return 0.28;
  return 0.2;
}

function linePointPadding(pointCount: number): number {
  if (pointCount === 1) return 0.5;
  if (pointCount <= 8) return 0.25;
  return 0.12;
}

export function responsiveXTickConfig(
  points: readonly InterfaceChartDatum[],
  width: number,
): ResponsiveXTickConfig {
  const narrow = width < 300;
  const maxLabelChars = maxAxisLabelChars(width);
  const fontSize = narrow ? 10 : 11;

  if (points.length <= 1) {
    return {
      values: points.map((point) => point.index),
      maxLabelChars,
      fontSize,
    };
  }

  const maxRenderedChars = Math.max(
    1,
    ...points.map((point) => Math.min(point.label.length, maxLabelChars)),
  );
  const estimatedPlotWidth = Math.max(120, width - (narrow ? 44 : 52));
  const charWidth = fontSize * 0.62;
  const minSlotWidth = Math.max(36, Math.round(maxRenderedChars * charWidth + 14));
  const capacity = Math.max(2, Math.floor(estimatedPlotWidth / minSlotWidth));

  if (points.length <= capacity) {
    return {
      values: points.map((point) => point.index),
      maxLabelChars,
      fontSize,
    };
  }

  const count = Math.min(points.length, capacity);
  const last = points.length - 1;
  const indices = new Set<number>();
  for (let i = 0; i < count; i++) {
    indices.add(Math.round((i * last) / Math.max(1, count - 1)));
  }

  return {
    values: [...indices].sort((a, b) => a - b),
    maxLabelChars,
    fontSize,
  };
}

function chartTheme(): Partial<ChartTheme> {
  return {
    foreground: "var(--muted-foreground)",
    muted: "var(--muted-foreground)",
    grid: "var(--border)",
    background: "transparent",
    palette: [...CHART_SERIES_COLORS],
    focusRing: {
      radius: 4.5,
      strokeWidth: 2,
      fill: "var(--card)",
    },
  };
}

function createSelectionController(
  selectedId: string | null,
  onSelect: InterfaceChartSelectionHandler,
) {
  return keyedSelection<InterfaceChartDatum, string, number, number>({
    selected: controlledSignal(selectedId, (_next, { reason }) => {
      if (reason.type === "select") {
        const datum = reason.point.datum;
        onSelect({ id: datum.id, label: datum.label, detail: datum.detail });
      } else {
        onSelect(null);
      }
    }),
    key: (datum) => datum.id,
  });
}

function chartTooltipContent(
  chartPoints: readonly ChartPoint<InterfaceChartDatum, number, number>[],
  seriesLabel: string,
) {
  const datum = chartPoints[0]?.datum;
  if (!datum) return { title: "", rows: [] };
  const rows = [
    {
      label: seriesLabel,
      value: datum.displayValue,
      color: datum.color,
      active: true,
    },
    ...(datum.detail && datum.detail !== datum.displayValue
      ? [{ label: datum.detail, value: "" }]
      : []),
  ];
  return { title: datum.label, rows };
}

function constantDomain(value: number, padRatio: number): readonly [number, number] {
  const pad = value === 0 ? 1 : Math.max(1, Math.abs(value) * padRatio);
  return [value - pad, value + pad];
}

export function interfaceBarChartDefinition(
  points: readonly InterfaceChartDatum[],
  options: {
    title?: string;
    selectedId: string | null;
    onSelect: InterfaceChartSelectionHandler;
  },
) {
  const indices = points.map((point) => point.index);
  const values = points.map((point) => point.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const hasNegative = minVal < 0;
  const allZero = minVal === 0 && maxVal === 0;
  const seriesLabel = options.title ?? "Value";
  const selection = createSelectionController(options.selectedId, options.onSelect);

  const barPadding = barBandPadding(points.length);
  const marks = [
    crosshair({
      x: {
        band: {
          fill: "var(--foreground)",
          fillOpacity: 0.06,
          radius: 4,
        },
      },
      y: false,
    }),
    ...(hasNegative
      ? [
          ruleY([0], {
            id: "zero-baseline",
            stroke: "var(--muted-foreground)",
            strokeOpacity: 0.45,
            strokeWidth: 1,
          }),
        ]
      : []),
    barY(points, {
      id: "bars",
      key: "id",
      x: "index",
      y: "value",
      color: "id",
      radius: { end: 4 },
      maxThickness: 56,
    }),
    whenSelected(
      barY(points, {
        id: "selected-bar",
        key: "id",
        x: "index",
        y: "value",
        color: "id",
        stroke: "var(--foreground)",
        strokeWidth: 1.75,
        radius: { end: 4 },
        maxThickness: 56,
      }),
      selection,
    ),
  ];

  return defineChart({
    chart: ({ width }) => {
      const xTicks = responsiveXTickConfig(points, width);
      const yTickCount = width < 360 ? 3 : 4;
      return {
        theme: chartTheme(),
        marks,
        scales: {
          x: {
            scale: scaleBand<number>().domain(indices).padding(barPadding),
            axis: {
              line: false,
              ticks: {
                values: xTicks.values,
                size: 0,
                format: (index: number) =>
                  truncateAxisLabel(points[index]?.label ?? "", xTicks.maxLabelChars),
              },
              tickLabels: {
                fontSize: xTicks.fontSize,
                opacity: 1,
                anchor: "middle",
                thin: { minGap: 6, priority: "ends" },
              },
            },
          },
          y: {
            scale: allZero ? scaleLinear().domain([0, 1]) : scaleLinear,
            nice: true,
            grid: { stroke: "var(--border)", strokeOpacity: 1, strokeDasharray: "3 3" },
            axis: {
              line: false,
              ticks: {
                size: 0,
                count: yTickCount,
                format: formatAxisNumber,
              },
              tickLabels: {
                fontSize: xTicks.fontSize,
                opacity: 1,
              },
            },
          },
        },
        color: {
          domain: points.map((point) => point.id),
          range: points.map((point) => point.color),
        },
      };
    },
    focus: "nearest-x",
    focusRing: false,
    keyboard: true,
    maxFocusDistance: Number.POSITIVE_INFINITY,
    selection,
    tooltip: {
      use: tooltip,
      portal,
      anchor: "point",
      placement: ["top", "right", "left", "bottom"],
      content: (chartPoints: readonly ChartPoint<InterfaceChartDatum, number, number>[]) =>
        chartTooltipContent(chartPoints, seriesLabel),
    },
  });
}

export function interfaceLineChartDefinition(
  points: readonly InterfaceChartDatum[],
  options: {
    title?: string;
    lineColor: string;
    selectedId: string | null;
    onSelect: InterfaceChartSelectionHandler;
  },
) {
  const indices = points.map((point) => point.index);
  const values = points.map((point) => point.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const crossesZero = minVal < 0 && maxVal > 0;
  const isFlat = minVal === maxVal;
  const seriesLabel = options.title ?? "Value";
  const selection = createSelectionController(options.selectedId, options.onSelect);

  const showRestingPoints = points.length <= 12;
  const marks = [
    ...(crossesZero
      ? [
          ruleY([0], {
            id: "zero-baseline",
            stroke: "var(--muted-foreground)",
            strokeOpacity: 0.45,
            strokeWidth: 1,
          }),
        ]
      : []),
    lineY(points, {
      id: "series-line",
      key: "id",
      x: "index",
      y: "value",
      stroke: options.lineColor,
      strokeWidth: 2,
      lineCap: "round",
      lineJoin: "round",
      points: showRestingPoints,
    }),
    crosshair({
      x: {
        stroke: "var(--muted-foreground)",
        strokeOpacity: 0.4,
        strokeDasharray: "3 3",
      },
      y: false,
    }),
    whenSelected(
      dot(points, {
        id: "selected-point",
        key: "id",
        x: "index",
        y: "value",
        r: 5.5,
        fill: "var(--card)",
        stroke: options.lineColor,
        strokeWidth: 2.5,
      }),
      selection,
    ),
  ];

  return defineChart({
    chart: ({ width }) => {
      const xTicks = responsiveXTickConfig(points, width);
      const yTickCount = width < 360 ? 3 : 4;
      const pointPadding = linePointPadding(points.length);
      return {
        theme: chartTheme(),
        marks,
        scales: {
          x: {
            scale: scalePoint<number>().domain(indices).padding(pointPadding),
            axis: {
              line: false,
              ticks: {
                values: xTicks.values,
                size: 0,
                format: (index: number) =>
                  truncateAxisLabel(points[index]?.label ?? "", xTicks.maxLabelChars),
              },
              tickLabels: {
                fontSize: xTicks.fontSize,
                opacity: 1,
                anchor: "middle",
                thin: { minGap: 6, priority: "ends" },
              },
            },
          },
          y: {
            scale: isFlat ? scaleLinear().domain(constantDomain(minVal, 0.2)) : scaleLinear,
            nice: true,
            grid: { stroke: "var(--border)", strokeOpacity: 1, strokeDasharray: "3 3" },
            axis: {
              line: false,
              ticks: {
                size: 0,
                count: yTickCount,
                format: formatAxisNumber,
              },
              tickLabels: {
                fontSize: xTicks.fontSize,
                opacity: 1,
              },
            },
          },
        },
        color: {
          range: [options.lineColor],
        },
      };
    },
    focus: "nearest-x",
    focusRing: {
      radius: 4.5,
      strokeWidth: 2,
      fill: "var(--card)",
      stroke: options.lineColor,
    },
    keyboard: true,
    maxFocusDistance: Number.POSITIVE_INFINITY,
    selection,
    tooltip: {
      use: tooltip,
      portal,
      anchor: "point",
      placement: ["top", "right", "left", "bottom"],
      content: (chartPoints: readonly ChartPoint<InterfaceChartDatum, number, number>[]) =>
        chartTooltipContent(chartPoints, seriesLabel),
    },
  });
}

export function interfaceSparklineDefinition(
  points: readonly InterfaceChartDatum[],
  options: {
    title?: string;
    lineColor: string;
    selectedId: string | null;
    onSelect: InterfaceChartSelectionHandler;
  },
) {
  const indices = points.map((point) => point.index);
  const values = points.map((point) => point.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const crossesZero = minVal < 0 && maxVal > 0;
  const isNonNegative = minVal >= 0;
  const [domainMin, domainMax] =
    minVal === maxVal
      ? constantDomain(minVal, 0.15)
      : ([minVal - (maxVal - minVal) * 0.08, maxVal + (maxVal - minVal) * 0.08] as const);

  const seriesLabel = options.title ?? "Value";
  const selection = createSelectionController(options.selectedId, options.onSelect);

  const marks = [
    ...(crossesZero
      ? [
          ruleY([0], {
            id: "sparkline-zero",
            stroke: "var(--muted-foreground)",
            strokeOpacity: 0.35,
            strokeWidth: 1,
            strokeDasharray: "2 2",
          }),
        ]
      : []),
    ...(isNonNegative && points.length >= 2
      ? [
          decorative(
            areaY(points, {
              id: "sparkline-area",
              key: "id",
              x: "index",
              y1: domainMin,
              y2: "value",
              fill: "url(#sparkline-area-fill)",
              fillOpacity: 1,
            }),
          ),
        ]
      : []),
    lineY(points, {
      id: "sparkline-line",
      key: "id",
      x: "index",
      y: "value",
      stroke: options.lineColor,
      strokeWidth: 1.75,
      lineCap: "round",
      lineJoin: "round",
      points: points.length === 1,
    }),
    crosshair({
      x: {
        stroke: "var(--muted-foreground)",
        strokeOpacity: 0.35,
        strokeDasharray: "2 2",
      },
      y: false,
    }),
    whenSelected(
      dot(points, {
        id: "sparkline-selected",
        key: "id",
        x: "index",
        y: "value",
        r: 3.5,
        fill: "var(--card)",
        stroke: options.lineColor,
        strokeWidth: 2,
      }),
      selection,
    ),
  ];

  return defineChart({
    guides: false,
    margin: { top: 5, right: 4, bottom: 5, left: 4 },
    theme: chartTheme(),
    gradients: isNonNegative
      ? [
          {
            id: "sparkline-area-fill",
            x1: 0,
            y1: 1,
            x2: 0,
            y2: 0,
            stops: [
              { offset: 0, color: options.lineColor, opacity: 0 },
              { offset: 1, color: options.lineColor, opacity: 0.14 },
            ],
          },
        ]
      : undefined,
    marks,
    scales: {
      x: {
        scale: scalePoint<number>()
          .domain(indices)
          .padding(points.length === 1 ? 0.5 : 0),
        axis: false,
      },
      y: {
        scale: scaleLinear().domain([domainMin, domainMax]),
        axis: false,
        grid: false,
      },
    },
    color: {
      range: [options.lineColor],
    },
    focus: "nearest-x",
    focusRing: {
      radius: 3.5,
      strokeWidth: 1.75,
      fill: "var(--card)",
      stroke: options.lineColor,
    },
    keyboard: true,
    maxFocusDistance: Number.POSITIVE_INFINITY,
    selection,
    tooltip: {
      use: tooltip,
      portal,
      anchor: "point",
      placement: ["top", "right", "left", "bottom"],
      content: (chartPoints: readonly ChartPoint<InterfaceChartDatum, number, number>[]) =>
        chartTooltipContent(chartPoints, seriesLabel),
    },
  });
}
