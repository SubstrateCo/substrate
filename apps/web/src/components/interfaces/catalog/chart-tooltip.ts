import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip, type ChartTooltipContent } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";

import type { ChartPoint } from "./chart-data";
import { formatValue } from "./format";
import { formatShortDateWithYear, parseDateOnly } from "@/lib/format/date";

type ChartProps = InterfaceComponentProps<"Chart">;
type TooltipProps = Pick<ChartProps, "x" | "xLabel" | "series" | "format" | "currency">;
interface TooltipPoint {
  datum: ChartPoint;
  color?: string;
}

export const chartTheme = {
  foreground: "var(--muted-foreground)",
  muted: "var(--muted-foreground)",
  grid: "var(--border)",
};

export const chartTooltipBase = { use: tooltip, portal, sticky: false } as const;

export function cartesianAxis(format: (value: string) => string) {
  return { line: false, ticks: { size: 0, format }, tickLabels: { fontSize: 11 } };
}

export function cartesianYScale(format: (value: number) => string) {
  return {
    scale: scaleLinear,
    nice: true,
    grid: { stroke: "var(--border)" },
    axis: { line: false, ticks: { size: 0, count: 4, format }, tickLabels: { fontSize: 11 } },
  };
}

function fieldLabel(key: string) {
  const words = key
    .replace(
      /([a-z0-9])([A-Z])/g,
      (_, before: string, after: string) => `${before} ${after.toLowerCase()}`,
    )
    .replace(/[_-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A value in full. A whole amount of money shows no cents. */
export function valueText(
  value: number,
  format: NonNullable<ChartProps["format"]>,
  currency?: string,
) {
  const decimals = format === "currency" && Number.isInteger(value) ? 0 : undefined;
  return formatValue(value, format, { currency, decimals });
}

export function chartTooltipContent(
  props: TooltipProps,
  points: readonly TooltipPoint[],
  primaryIndex = -1,
): ChartTooltipContent {
  const first = points.at(0);
  if (!first) return { rows: [] };
  const date = parseDateOnly(first.datum.x);
  const category = date ? formatShortDateWithYear(date) : first.datum.x;
  const categoryLabel = props.xLabel ?? (date ? "Date" : fieldLabel(props.x));
  const rows = points.map((point) => {
    const series = props.series.find((item) => (item.label ?? item.key) === point.datum.series);
    return {
      label: series?.label ?? fieldLabel(series?.key ?? point.datum.series),
      value: valueText(point.datum.value, props.format ?? "number", props.currency),
    };
  });
  if (points.length === 1) return { rows: [{ label: categoryLabel, value: category }, ...rows] };
  return {
    title: `${categoryLabel}: ${category}`,
    rows: rows.map((row, index) => ({
      ...row,
      color: points[index]!.color,
      active: index === primaryIndex,
    })),
  };
}
