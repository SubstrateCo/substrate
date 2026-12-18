import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { areaY, barY, defineChart, group, lineY, stack } from "@tanstack/charts";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scalePoint } from "@tanstack/charts/scales/point";

import { useMemo, useState, type ReactNode } from "react";

import {
  barListItems,
  chartPoints,
  chartSlices,
  otherSlice,
  paletteColor,
  seriesColors,
  seriesLabels,
  type ChartColor,
  type ChartPoint,
} from "./chart-data";
import {
  cartesianAxis,
  cartesianYScale,
  chartTheme,
  chartTooltipBase,
  chartTooltipContent,
  valueText,
} from "./chart-tooltip";
import type { CatalogProps } from "./components";
import { ContentNotice } from "@/components/feedback/content-notice";
import { formatShortDate, parseDateOnly } from "@/lib/format/date";
import { numberFormat } from "@/lib/format/number";
import { cn } from "cn";
import { ChartColumn } from "lucide-react";

type ChartProps = InterfaceComponentProps<"Chart">;
type ValueFormat = NonNullable<ChartProps["format"]>;

const heights = { sm: 160, md: 240, lg: 320 } as const;
const fills: Record<ChartColor, string> = {
  "chart-1": "bg-chart-1",
  "chart-2": "bg-chart-2",
  "chart-3": "bg-chart-3",
  "chart-4": "bg-chart-4",
  "chart-5": "bg-chart-5",
  "chart-6": "bg-chart-6",
};
const inks: Record<ChartColor, string> = {
  "chart-1": "text-chart-1",
  "chart-2": "text-chart-2",
  "chart-3": "text-chart-3",
  "chart-4": "text-chart-4",
  "chart-5": "text-chart-5",
  "chart-6": "text-chart-6",
};
const paint = (color: ChartColor) => `var(--${color})`;

function tickText(value: number, format: ValueFormat, currency?: string) {
  if (format === "percent")
    return numberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(value);
  const compact = { notation: "compact", maximumFractionDigits: 1 } as const;
  if (format === "currency" && currency)
    return numberFormat(undefined, { style: "currency", currency, ...compact }).format(value);
  return numberFormat(undefined, compact).format(value);
}

function tickLabel(value: string) {
  const date = parseDateOnly(value);
  const label = date ? formatShortDate(date) : value;
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

function seriesChart(props: ChartProps, points: ChartPoint[]) {
  const { type, stack: mode = "stacked", format = "number", currency } = props;
  const labels = seriesLabels(props.series);
  const categories = [...new Set(points.map((point) => point.x))];
  const shares = mode === "percent" && type !== "line";
  const whole = !shares && format !== "percent" && points.every((p) => Number.isInteger(p.value));
  const stacked = stack({ order: labels, offset: shares ? "normalize" : "diverging" });
  const channels = {
    x: "x",
    color: "series",
    key: (p: ChartPoint) => `${p.x}:${p.series}`,
  } as const;
  const values = { ...channels, y: "value" } as const;
  const line = lineY(points, { ...values, strokeWidth: 2, points: categories.length <= 16 });
  let marks;
  if (type === "bar")
    marks = [
      barY(points, {
        ...values,
        layout: mode === "grouped" ? group({ padding: 0.1 }) : stacked,
        radius: { end: 3 },
        maxThickness: 56,
      }),
    ];
  else if (type === "line") marks = [line];
  else if (mode === "grouped")
    marks = [areaY(points, { ...channels, y1: 0, y2: "value", fillOpacity: 0.14 }), line];
  else marks = [areaY(points, { ...values, layout: stacked, fillOpacity: 0.8 })];
  return defineChart({
    theme: chartTheme,
    marks,
    scales: {
      x: {
        scale:
          type === "bar"
            ? scaleBand<string>().domain(categories).padding(0.3)
            : scalePoint<string>().domain(categories).padding(0.2),
        axis: cartesianAxis(tickLabel),
      },
      y: cartesianYScale((value) =>
        whole && !Number.isInteger(value)
          ? ""
          : tickText(value, shares ? "percent" : format, currency),
      ),
    },
    color: { domain: labels, range: seriesColors(props.series).map(paint) },
    focus: "group-x",
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: {
      ...chartTooltipBase,
      content: (pts, ctx) =>
        chartTooltipContent(
          props,
          pts,
          pts.findIndex((p) => p === ctx.primaryPoint),
        ),
    },
  });
}

function donutChart(
  props: ChartProps,
  slices: ReturnType<typeof chartSlices>,
  colors: ChartColor[],
) {
  const { format = "number", currency } = props;
  return defineChart({
    theme: chartTheme,
    marks: [
      polar({
        inset: 4,
        marks: [
          radialArc(pie(slices, { value: "value", gapAngle: 0.03 }), {
            innerRadius: ({ radius }) => radius * 0.62,
            cornerRadius: 3,
            color: "label",
            key: "label",
          }),
        ],
        scales: { angle: null, radius: null },
      }),
    ],
    scales: { x: null, y: null },
    color: { domain: slices.map((s) => s.label), range: colors.map(paint) },
    tooltip: {
      ...chartTooltipBase,
      format: (point) => `${point.datum.label}: ${valueText(point.datum.value, format, currency)}`,
    },
  });
}

function useSettled<T>(value: T): T {
  const text = JSON.stringify(value);
  const [held, setHeld] = useState({ value, text });
  if (held.text === text) return held.value;
  setHeld({ value, text });
  return value;
}

type ChartLegendItem = { label: string; color: ChartColor; value?: string };
type BuiltChart = { empty: boolean; chart: ReactNode; legend: ChartLegendItem[] };

function buildChart(props: ChartProps): BuiltChart {
  const { format = "number", currency } = props;
  const labels = seriesLabels(props.series);
  const surface = {
    height: heights[props.height ?? "md"],
    ariaLabel: `${props.type} chart of ${labels.join(", ")} by ${props.x}`,
  };
  if (props.type === "donut") {
    const slices = chartSlices(props.rows, props.x, props.series[0]!.key);
    const colors: ChartColor[] = slices.map((s, i) =>
      s.label === otherSlice ? "chart-6" : paletteColor(i),
    );
    return {
      empty: slices.length === 0,
      chart: <Chart definition={donutChart(props, slices, colors)} {...surface} />,
      legend: slices.map((s, i) => ({
        label: s.label,
        color: colors[i]!,
        value: valueText(s.value, format, currency),
      })),
    };
  }
  const points = chartPoints(props.rows, props.x, props.series);
  const colors = seriesColors(props.series);
  return {
    empty: points.length === 0,
    chart: <Chart definition={seriesChart(props, points)} {...surface} />,
    legend: labels.length > 1 ? labels.map((label, i) => ({ label, color: colors[i]! })) : [],
  };
}

export function ChartView({ element }: CatalogProps<"Chart">) {
  const props = useSettled(element.props);
  const chart = useMemo(() => buildChart(props), [props]);
  if (chart.empty)
    return (
      <ContentNotice
        variant="compact"
        icon={ChartColumn}
        title={props.emptyText ?? "No data to chart"}
      />
    );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {chart.chart}
      {chart.legend.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {chart.legend.map((item) => (
            <li key={item.label} className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-xs", fills[item.color])}
              />
              <span className="truncate">{item.label}</span>
              {item.value && <span className="text-foreground tabular-nums">{item.value}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BarListView({ element }: CatalogProps<"BarList">) {
  const { rows, labelKey, valueKey, format = "number", currency, color, emptyText } = element.props;
  const items = barListItems(rows, labelKey, valueKey);
  if (items.length === 0)
    return (
      <ContentNotice variant="compact" icon={ChartColumn} title={emptyText ?? "Nothing to show"} />
    );
  return (
    <ul className="flex min-w-0 flex-col gap-1">
      {items.map((item, index) => (
        <li
          key={index}
          className="relative flex min-w-0 items-center justify-between gap-3 px-2 py-1 text-sm"
        >
          <span
            aria-hidden="true"
            className={cn(
              "absolute inset-y-0 left-0 w-(--bar-share) rounded-md opacity-20",
              fills[color ?? "chart-1"],
            )}
            style={{ "--bar-share": `${item.share * 100}%` }}
          />
          <span className="relative truncate">{item.label}</span>
          <span className="relative shrink-0 text-muted-foreground tabular-nums">
            {valueText(item.value, format, currency)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Sparkline({ values, color }: { values: number[]; color: ChartColor }) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * 100).toFixed(2)},${(26 - ((v - low) / span) * 24).toFixed(2)}`,
    )
    .join(" ");
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      className={cn("h-7 w-full", inks[color])}
    >
      <polygon points={`0,28 ${points} 100,28`} fill="currentColor" fillOpacity={0.12} />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
