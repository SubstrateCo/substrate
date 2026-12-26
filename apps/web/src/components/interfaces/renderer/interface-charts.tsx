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

function fullChartContainerClass(embedded: boolean): string {
  return embedded ? EMBEDDED_FRAME_CLASS : STANDALONE_FRAME_CLASS;
}

export function InterfaceBarChart({ node, path, embedded = false }: InterfaceChartProps) {
  const { selected, select } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const defaultColor =
    resolveSeriesColor(node.props.color ?? node.props.fill ?? node.props.stroke) ??
    "var(--chart-1)";

  const points = useMemo(
    () => extractChartPoints(node, path, defaultColor, true),
    [node, path, defaultColor],
  );

  const selectedId =
    selected && points.some((point) => point.id === selected.id) ? selected.id : null;

  const definition = useMemo(
    () =>
      points.length > 0
        ? interfaceBarChartDefinition(points, { title, selectedId, onSelect: select })
        : null,
    [points, title, selectedId, select],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && selectedId !== null) {
      select(null);
    }
  };

  if (!definition) {
    return (
      <div className={fullChartContainerClass(embedded)}>
        {title && (
          <Heading level={3} variant="title">
            {title}
          </Heading>
        )}
        <p className="text-xs text-muted-foreground">No chart data</p>
      </div>
    );
  }

  return (
    <div className={fullChartContainerClass(embedded)} onKeyDown={handleKeyDown}>
      {title && (
        <Heading level={3} variant="title">
          {title}
        </Heading>
      )}
      <div className="w-full min-w-0">
        <Chart
          definition={definition}
          height={FULL_CHART_HEIGHT}
          ariaLabel={title ?? "Bar chart"}
          ariaDescription={CHART_INTERACTION_DESCRIPTION}
          className="text-xs text-muted-foreground"
          style={CHART_STYLE}
        />
      </div>
    </div>
  );
}

export function InterfaceLineChart({ node, path, embedded = false }: InterfaceChartProps) {
  const { selected, select } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const lineColor =
    resolveSeriesColor(node.props.stroke ?? node.props.color ?? node.props.fill) ??
    "var(--chart-1)";

  const points = useMemo(
    () => extractChartPoints(node, path, lineColor, false),
    [node, path, lineColor],
  );

  const selectedId =
    selected && points.some((point) => point.id === selected.id) ? selected.id : null;

  const definition = useMemo(
    () =>
      points.length > 0
        ? interfaceLineChartDefinition(points, {
            title,
            lineColor,
            selectedId,
            onSelect: select,
          })
        : null,
    [points, title, lineColor, selectedId, select],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && selectedId !== null) {
      select(null);
    }
  };

  if (!definition) {
    return (
      <div className={fullChartContainerClass(embedded)}>
        {title && (
          <Heading level={3} variant="title">
            {title}
          </Heading>
        )}
        <p className="text-xs text-muted-foreground">No chart data</p>
      </div>
    );
  }

  return (
    <div className={fullChartContainerClass(embedded)} onKeyDown={handleKeyDown}>
      {title && (
        <Heading level={3} variant="title">
          {title}
        </Heading>
      )}
      <div className="w-full min-w-0">
        <Chart
          definition={definition}
          height={FULL_CHART_HEIGHT}
          ariaLabel={title ?? "Line chart"}
          ariaDescription={CHART_INTERACTION_DESCRIPTION}
          className="text-xs text-muted-foreground"
          style={CHART_STYLE}
        />
      </div>
    </div>
  );
}

export function InterfaceSparkline({ node, path }: InterfaceChartProps) {
  const { selected, select } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const lineColor =
    resolveSeriesColor(node.props.stroke ?? node.props.color ?? node.props.fill) ??
    "var(--chart-1)";

  const points = useMemo(
    () => extractChartPoints(node, path, lineColor, false),
    [node, path, lineColor],
  );

  const selectedId =
    selected && points.some((point) => point.id === selected.id) ? selected.id : null;

  const definition = useMemo(
    () =>
      points.length > 0
        ? interfaceSparklineDefinition(points, {
            title,
            lineColor,
            selectedId,
            onSelect: select,
          })
        : null,
    [points, title, lineColor, selectedId, select],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && selectedId !== null) {
      select(null);
    }
  };

  if (!definition) {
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

  return (
    <div className="w-full min-w-0" onKeyDown={handleKeyDown}>
      <Chart
        definition={definition}
        height={SPARKLINE_HEIGHT}
        ariaLabel={title ?? "Sparkline"}
        ariaDescription={CHART_INTERACTION_DESCRIPTION}
        className="text-xs text-muted-foreground"
        style={CHART_STYLE}
      />
    </div>
  );
}
