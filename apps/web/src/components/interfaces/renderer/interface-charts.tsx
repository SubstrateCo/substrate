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
import { nodeTitle } from "./renderer-props";
import { Heading } from "@/components/ui/heading";

export type InterfaceChartProps = {
  node: InterfaceNode;
  path: string;
  embedded?: boolean;
};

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
  BarChart: { define: interfaceBarChartDefinition, label: "Bar chart", height: 220 },
  LineChart: { define: interfaceLineChartDefinition, label: "Line chart", height: 220 },
  Sparkline: { define: interfaceSparklineDefinition, label: "Sparkline", height: 56 },
};

function chartColor({ color, fill, stroke }: InterfaceNode["props"], isBar: boolean) {
  const token = isBar ? (color ?? fill ?? stroke) : (stroke ?? color ?? fill);
  return resolveSeriesColor(token) ?? "var(--chart-1)";
}

export function InterfaceChart({
  node,
  path,
  embedded = false,
  variant,
}: InterfaceChartProps & { variant: keyof typeof CHARTS }) {
  const isBar = variant === "BarChart";
  const isSparkline = variant === "Sparkline";
  const { selected, select } = useInterfaceRendererContext();
  const title = nodeTitle(node);
  const lineColor = chartColor(node.props, isBar);
  const { define, height, label } = CHARTS[variant];

  const points = useMemo(
    () => extractChartPoints(node, path, lineColor, isBar),
    [node, path, lineColor, isBar],
  );

  const selectedId =
    selected && points.some((point) => point.id === selected.id) ? selected.id : null;

  const definition = useMemo(
    () =>
      points.length > 0 ? define(points, { title, lineColor, selectedId, onSelect: select }) : null,
    [points, title, lineColor, selectedId, select, define],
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
        aria-label={`${title || label}: No chart data`}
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
        height={height}
        ariaLabel={title ?? label}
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
