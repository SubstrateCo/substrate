import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { Chart } from "@tanstack/charts/react";

import { useMemo, type CSSProperties, type KeyboardEvent } from "react";

import {
  extractChartPoints,
  interfaceBarChartDefinition,
  interfaceLineChartDefinition,
  interfaceSparklineDefinition,
  resolveSeriesColor,
} from "./interface-chart-definitions";
import { useInterfaceRendererContext } from "./renderer-context";
import { stringProp } from "./renderer-props";
import { Heading } from "@/components/ui/heading";

export type InterfaceChartProps = {
  node: InterfaceNode;
  path: string;
  embedded?: boolean;
};

const FULL_CHART_HEIGHT = 220;
const SPARKLINE_HEIGHT = 56;
const CHART_INTERACTION_DESCRIPTION =
  "Arrow keys explore points. Enter, Space, or click selects; Escape clears.";

const CHART_STYLE: CSSProperties = {
  "--ts-chart-tooltip-max-width": "min(20rem, calc(100vw - 2rem))",
  "--ts-chart-tooltip-font": "inherit",
  "--ts-chart-focus-fill": "var(--card)",
  "--ts-chart-crosshair-marker-fill": "var(--card)",
};

const STANDALONE_FRAME_CLASS =
  "flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3";
const EMBEDDED_FRAME_CLASS = "flex min-w-0 flex-col gap-2";

const CHARTS = {
  BarChart: { define: interfaceBarChartDefinition, label: "Bar chart" },
  LineChart: { define: interfaceLineChartDefinition, label: "Line chart" },
  Sparkline: { define: interfaceSparklineDefinition, label: "Sparkline" },
};

export function InterfaceChart({
  node,
  path,
  embedded = false,
  variant,
}: InterfaceChartProps & { variant: keyof typeof CHARTS }) {
  const isBar = variant === "BarChart";
  const isSparkline = variant === "Sparkline";
  const { selected, select } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const lineColor =
    resolveSeriesColor(
      isBar
        ? (node.props.color ?? node.props.fill ?? node.props.stroke)
        : (node.props.stroke ?? node.props.color ?? node.props.fill),
    ) ?? "var(--chart-1)";

  const points = useMemo(
    () => extractChartPoints(node, path, lineColor, isBar),
    [node, path, lineColor, isBar],
  );

  const selectedId =
    selected && points.some((point) => point.id === selected.id) ? selected.id : null;

  const definition = useMemo(
    () =>
      points.length > 0
        ? CHARTS[variant].define(points, {
            title,
            lineColor,
            selectedId,
            onSelect: select,
          })
        : null,
    [points, title, lineColor, selectedId, select, variant],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && selectedId !== null) {
      select(null);
    }
  };

  if (isSparkline && !definition) {
    return (
      <div
        role="img"
        aria-label={title ? `${title}: No chart data` : "Sparkline: No chart data"}
        className="flex h-14 w-full min-w-0 items-center text-xs text-muted-foreground"
      >
        No chart data
      </div>
    );
  }

  const chart = definition ? (
    <div className="w-full min-w-0" onKeyDown={isSparkline ? handleKeyDown : undefined}>
      <Chart
        definition={definition}
        height={isSparkline ? SPARKLINE_HEIGHT : FULL_CHART_HEIGHT}
        ariaLabel={title ?? CHARTS[variant].label}
        ariaDescription={CHART_INTERACTION_DESCRIPTION}
        className="text-xs text-muted-foreground"
        style={CHART_STYLE}
      />
    </div>
  ) : (
    <p className="text-xs text-muted-foreground">No chart data</p>
  );

  if (isSparkline) return chart;

  return (
    <div
      className={embedded ? EMBEDDED_FRAME_CLASS : STANDALONE_FRAME_CLASS}
      onKeyDown={definition ? handleKeyDown : undefined}
    >
      {title && (
        <Heading level={3} variant="title">
          {title}
        </Heading>
      )}
      {chart}
    </div>
  );
}
