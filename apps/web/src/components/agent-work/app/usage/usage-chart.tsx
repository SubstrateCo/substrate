import { Chart } from "@tanstack/charts/react";

import { useMemo } from "react";

import { usageChartDefinition } from "./usage-chart-definition";
import { ModelLabel } from "./usage-model-label";
import type { ModelUsage, UsageBucket, UsageDays, UsageGroupBy, UsageMode } from "./usage-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { BarChart3 } from "lucide-react";

export function UsageChart({
  buckets,
  models,
  mode,
  days,
  groupBy = "model",
}: {
  buckets: UsageBucket[];
  models: ModelUsage[];
  mode: UsageMode;
  days: UsageDays;
  groupBy?: UsageGroupBy;
}) {
  const definition = useMemo(
    () => usageChartDefinition(buckets, models, mode, days),
    [buckets, models, mode, days],
  );
  const unavailable = mode === "tokens" && models.every((model) => model.tokens === null);
  const unpriced = mode === "costUsd" && models.every((model) => model.pricedTurns === 0);
  if (unavailable || unpriced)
    return (
      <ContentNotice
        variant="compact"
        icon={BarChart3}
        title={unpriced ? "No cost data" : "No token data"}
        description={unpriced ? "View Tokens or Turns." : "View Turns."}
      />
    );
  const metric = { costUsd: "Estimated API cost in USD", tokens: "Tokens", turns: "Turns" }[mode];
  return (
    <div className="min-w-0 space-y-4">
      <Chart
        definition={definition}
        height={224}
        ariaLabel={`${metric} by ${groupBy} over the last ${days === 1 ? "24 hours" : `${days} days`}`}
        ariaDescription="Arrow keys explore periods. Enter, Space or tap pins details; Escape dismisses."
        className="text-xs text-muted-foreground"
        style={{
          "--ts-chart-tooltip-max-width": "min(20rem, calc(100vw - 2rem))",
          "--ts-chart-tooltip-font": "inherit",
        }}
      />
      <div
        aria-label={groupBy === "device" ? "Devices" : "Models"}
        className="flex max-h-12 flex-wrap gap-x-4 gap-y-2 overflow-y-auto text-xs text-muted-foreground"
      >
        {models.map((model) => (
          <ModelLabel key={model.id} model={model} />
        ))}
      </div>
    </div>
  );
}
