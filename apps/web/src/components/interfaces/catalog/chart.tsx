import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { areaY, barY, defineChart, group, lineY, stack } from "@tanstack/charts";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";

import { useMemo, useState } from "react";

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
import type { CatalogProps } from "./components";
import { formatValue } from "./format";
import { ContentNotice } from "@/components/feedback/content-notice";
import { numberFormat } from "@/components/table/columns/number-format";
import { formatShortDate, parseDateOnly } from "@/lib/format/date";
import { cn } from "cn";
import { ChartColumn } from "lucide-react";

type ChartProps = InterfaceComponentProps<"Chart">;
type ValueFormat = NonNullable<ChartProps["format"]>;

const heights = { sm: 160, md: 240, lg: 320 } as const;
const theme = {
  foreground: "var(--muted-foreground)",
  muted: "var(--muted-foreground)",
  grid: "var(--border)",
};
const otherColor: ChartColor = "chart-6";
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
/** The paint a chart mark takes for a palette colour. */
const paint = (color: ChartColor) => `var(--${color})`;

/** A short value for an axis tick: 12K, $1.2M, 40%. */
function tickText(value: number, format: ValueFormat, currency?: string) {
  if (format === "percent")
    return numberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(value);
  const compact = { notation: "compact", maximumFractionDigits: 1 } as const;
  if (format === "currency" && currency)
    return numberFormat(undefined, { style: "currency", currency, ...compact }).format(value);
  return numberFormat(undefined, compact).format(value);
}

/** A value in full. A whole amount of money shows no cents. */
function valueText(value: number, format: ValueFormat, currency?: string) {
  const decimals = format === "currency" && Number.isInteger(value) ? 0 : undefined;
  return formatValue(value, format, { currency, decimals });
}

function categoryText(value: string) {
  const date = parseDateOnly(value);
  return date ? formatShortDate(date) : value;
}

function tickLabel(value: string) {
  const label = categoryText(value);
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

function seriesChart(props: ChartProps, points: ChartPoint[]) {
  const { type, stack: mode = "stacked", format = "number", currency } = props;
  const labels = seriesLabels(props.series);
  const categories = [...new Set(points.map((point) => point.x))];
  const shares = mode === "percent" && type !== "line";
  // Counts take whole ticks: half a deal is not a value.
  const whole =
    !shares && format !== "percent" && points.every((point) => Number.isInteger(point.value));
  const stacked = stack({ order: labels, offset: shares ? "normalize" : "diverging" });
  const key = (point: ChartPoint) => `${point.x}:${point.series}`;
  const line = lineY(points, {
    x: "x",
    y: "value",
    color: "series",
    key,
    strokeWidth: 2,
    points: categories.length <= 16,
  });
  let marks;
  if (type === "bar")
    marks = [
      barY(points, {
        x: "x",
        y: "value",
        color: "series",
        key,
        layout: mode === "grouped" ? group({ padding: 0.1 }) : stacked,
        radius: { end: 3 },
        maxThickness: 56,
      }),
    ];
  else if (type === "line") marks = [line];
  else if (mode === "grouped")
    marks = [
      areaY(points, { x: "x", y1: 0, y2: "value", color: "series", key, fillOpacity: 0.14 }),
      line,
    ];
  else
    marks = [
      areaY(points, {
        x: "x",
        y: "value",
        color: "series",
        key,
        layout: stacked,
        fillOpacity: 0.8,
      }),
    ];
  return defineChart({
    theme,
    marks,
    scales: {
      x: {
        scale:
          type === "bar"
            ? scaleBand<string>().domain(categories).padding(0.3)
            : scalePoint<string>().domain(categories).padding(0.2),
        axis: { line: false, ticks: { size: 0, format: tickLabel }, tickLabels: { fontSize: 11 } },
      },
      y: {
        scale: scaleLinear,
        nice: true,
        grid: { stroke: "var(--border)" },
        axis: {
          line: false,
          ticks: {
            size: 0,
            count: 4,
            format: (value) =>
              whole && !Number.isInteger(value)
                ? ""
                : tickText(value, shares ? "percent" : format, currency),
          },
          tickLabels: { fontSize: 11 },
        },
      },
    },
    color: { domain: labels, range: seriesColors(props.series).map(paint) },
    focus: "group-x",
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: {
      use: tooltip,
      portal,
      sticky: false,
      items: [
        { channel: "x", text: (point) => categoryText(point.datum.x) },
        { channel: "y", text: (point) => valueText(point.datum.value, format, currency) },
      ],
    },
  });
}

function donutChart(props: ChartProps, slices: ReturnType<typeof chartSlices>) {
  const { format = "number", currency } = props;
  return defineChart({
    theme,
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
    color: { domain: slices.map((slice) => slice.label), range: sliceColors(slices).map(paint) },
    tooltip: {
      use: tooltip,
      portal,
      sticky: false,
      format: (point) => `${point.datum.label}: ${valueText(point.datum.value, format, currency)}`,
    },
  });
}

function sliceColors(slices: ReturnType<typeof chartSlices>) {
  return slices.map((slice, index) =>
    slice.label === otherSlice ? otherColor : paletteColor(index),
  );
}

/** The same props object while the props read the same, so a chart rebuilds only for new data. */
function useSettled<T>(value: T): T {
  const text = JSON.stringify(value);
  const [held, setHeld] = useState({ value, text });
  if (held.text === text) return held.value;
  setHeld({ value, text });
  return value;
}

interface LegendItem {
  label: string;
  color: ChartColor;
  value?: string;
}

function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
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
  );
}

function buildChart(props: ChartProps) {
  const { format = "number", currency } = props;
  const labels = seriesLabels(props.series);
  const surface = {
    height: heights[props.height ?? "md"],
    ariaLabel: `${props.type} chart of ${labels.join(", ")} by ${props.x}`,
  };
  if (props.type === "donut") {
    const slices = chartSlices(props.rows, props.x, props.series[0]!.key);
    const colors = sliceColors(slices);
    return {
      empty: slices.length === 0,
      chart: <Chart definition={donutChart(props, slices)} {...surface} />,
      legend: slices.map((slice, index) => ({
        label: slice.label,
        color: colors[index]!,
        value: valueText(slice.value, format, currency),
      })),
    };
  }
  const points = chartPoints(props.rows, props.x, props.series);
  const colors = seriesColors(props.series);
  return {
    empty: points.length === 0,
    chart: <Chart definition={seriesChart(props, points)} {...surface} />,
    legend:
      labels.length > 1 ? labels.map((label, index) => ({ label, color: colors[index]! })) : [],
  };
}

export function ChartView({ element }: CatalogProps<"Chart">) {
  const props = useSettled(element.props);
  const [input, setInput] = useState<"pointer" | "keyboard">("keyboard");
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
    <div
      className="flex min-w-0 flex-col gap-2"
      data-chart-input={input}
      onPointerDownCapture={() => setInput("pointer")}
      onKeyDownCapture={() => setInput("keyboard")}
    >
      {chart.chart}
      {chart.legend.length > 0 && <Legend items={chart.legend} />}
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
          // oxlint-disable-next-line react/no-array-index-key -- labels may repeat and rows have no ID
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

/** The recent values of a metric as a small line. Decorative: the metric shows the number. */
export function Sparkline({ values, color }: { values: number[]; color: ChartColor }) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 100;
      return `${x.toFixed(2)},${(26 - ((value - low) / span) * 24).toFixed(2)}`;
    })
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
