import type { JsonValue } from "@substrate/contracts/harness-runtime";
import { chartColors, type InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { z } from "zod";

type Series = InterfaceComponentProps<"Chart">["series"];
export type ChartColor = (typeof chartColors)[number];
/** What a rows prop resolves to: the rows, or whatever the state path holds before they load. */
type Rows = JsonValue | undefined;

/** One mark: a series' value at a category. */
export interface ChartPoint {
  x: string;
  series: string;
  value: number;
}

// Rows come from script state, which may still be loading or hold something else.
const rowList = z.array(z.record(z.string(), z.json())).catch([]);
const category = z.union([z.string().min(1), z.number()]);
const amount = z.number();

export const otherSlice = "Other";

export function seriesLabels(series: Series) {
  return series.map((item) => item.label ?? item.key);
}

/** The palette colour at a position, starting again after the last. */
export function paletteColor(index: number): ChartColor {
  return chartColors[index % chartColors.length]!;
}

/** A colour for each series: its own, or the palette colour at its position. */
export function seriesColors(series: readonly { color?: ChartColor }[]) {
  return series.map((item, index) => item.color ?? paletteColor(index));
}

/**
 * One point per row and series, in row order. A row without a category is left out, and so is a
 * value that is not a number, so a gap in the data shows as a gap in the chart.
 */
export function chartPoints(rows: Rows, x: string, series: Series): ChartPoint[] {
  const labels = seriesLabels(series);
  return rowList.parse(rows).flatMap((row) => {
    const at = category.safeParse(row[x]);
    if (!at.success) return [];
    return series.flatMap((item, index) => {
      const value = amount.safeParse(row[item.key]);
      return value.success
        ? [{ x: String(at.data), series: labels[index]!, value: value.data }]
        : [];
    });
  });
}

/** Labelled positive totals, largest first. Slices after `limit` merge into one "Other". */
export function chartSlices(rows: Rows, labelKey: string, valueKey: string, limit = 5) {
  const totals = new Map<string, number>();
  for (const row of rowList.parse(rows)) {
    const label = category.safeParse(row[labelKey]);
    const value = amount.safeParse(row[valueKey]);
    if (!label.success || !value.success || value.data <= 0) continue;
    const key = String(label.data);
    totals.set(key, (totals.get(key) ?? 0) + value.data);
  }
  const slices = [...totals]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
  if (slices.length <= limit) return slices;
  const rest = slices.slice(limit).reduce((sum, slice) => sum + slice.value, 0);
  return [...slices.slice(0, limit), { label: otherSlice, value: rest }];
}

/** Labelled numbers for a bar list, in row order, with each one's share of the largest. */
export function barListItems(rows: Rows, labelKey: string, valueKey: string) {
  const items = rowList.parse(rows).flatMap((row) => {
    const label = category.safeParse(row[labelKey]);
    const value = amount.safeParse(row[valueKey]);
    return label.success && value.success ? [{ label: String(label.data), value: value.data }] : [];
  });
  const largest = Math.max(0, ...items.map((item) => item.value));
  return items.map((item) => ({
    ...item,
    share: largest > 0 ? Math.max(0, item.value) / largest : 0,
  }));
}
