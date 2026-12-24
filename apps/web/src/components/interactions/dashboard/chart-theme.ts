import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";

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
