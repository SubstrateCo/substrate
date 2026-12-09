import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import type { ChartTooltipContent } from "@tanstack/charts/tooltip";

import type { ChartPoint } from "./chart-data";
import { formatValue } from "./format";
import { formatShortDateWithYear, parseDateOnly } from "@/lib/format/date";

type ChartProps = InterfaceComponentProps<"Chart">;
type TooltipProps = Pick<ChartProps, "x" | "xLabel" | "series" | "format" | "currency">;
interface TooltipPoint {
  datum: ChartPoint;
  color?: string;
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
