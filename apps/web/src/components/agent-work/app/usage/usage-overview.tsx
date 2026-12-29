import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { useEffect, type ReactNode } from "react";

import { UsageBreakdown } from "./usage-breakdown";
import { UsageChart } from "./usage-chart";
import { UsageFilters } from "./usage-filters";
import {
  cacheReadShare,
  formatCost,
  formatCount,
  summarizeUsage,
  tokenLabel,
  type UsageDays,
  type UsageFilters as UsageFilterValue,
  type UsageMode,
  type UsageTotals,
} from "./usage-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSection } from "@/components/layout/page-layout";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatShortDate } from "@/lib/format/date";
import { localWorkEnabled, usageOptions } from "@/queries/agent-work/bridge/local";
import { BarChart3, Laptop } from "lucide-react";

function UsageStats({ totals }: { totals: UsageTotals }) {
  const share = cacheReadShare(totals);
  return (
    <dl className="grid grid-cols-2 gap-4 @xl:grid-cols-4">
      {[
        ["Est. API cost", totals.pricedTurns ? formatCost(totals.costUsd) : "—"],
        ["Total tokens", tokenLabel(totals, "tokens")],
        ["Turns", formatCount(totals.turns)],
        ["Cache read share", share === null ? "—" : `${Math.round(share * 100)}%`],
      ].map(([label, value]) => (
        <div key={label} className="min-w-0 space-y-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-medium tracking-tight tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const metricHeadings = {
  costUsd: "cost",
  tokens: "tokens",
  turns: "turns",
} as const;

export function UsageOverview({
  agents,
  deviceId,
  initialAgentId,
  days,
  mode,
  filters,
  modelColors,
  onColorsChange,
  onDaysChange,
  onModeChange,
  onFiltersChange,
}: {
  agents: AgentConfiguration[];
  deviceId?: string;
  initialAgentId?: string;
  days: UsageDays;
  mode: UsageMode;
  filters: UsageFilterValue;
  modelColors: Map<string, string>;
  onColorsChange: (colors: Map<string, string>) => void;
  onDaysChange: (days: UsageDays) => void;
  onModeChange: (mode: UsageMode) => void;
  onFiltersChange: (filters: UsageFilterValue) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const query = useQuery(usageOptions(userId, organizationId, days, deviceId));
  const report = query.data;
  const summary = report ? summarizeUsage(report, filters, modelColors) : undefined;
  const colors = summary?.modelColors;
  useEffect(() => {
    if (colors && colors.size > modelColors.size) onColorsChange(colors);
  }, [colors, modelColors, onColorsChange]);
  const first = report?.buckets[0];
  const last = report?.buckets.at(-1);
  let period: string | undefined;
  if (first !== undefined && last !== undefined) {
    period = `${formatShortDate(first)} – ${formatShortDate(last)}`;
    if (formatShortDate(first) === formatShortDate(last)) period = formatShortDate(last);
  }

  if (!localWorkEnabled(userId, organizationId, deviceId, initialAgentId))
    return (
      <ContentNotice
        icon={Laptop}
        title="Usage stays on the desktop that ran the agent"
        description="Open Usage in the desktop app on the agent’s home device to see its history."
      />
    );

  let results: ReactNode;
  if (!report && query.isError)
    results = (
      <ErrorState
        title="Couldn’t load usage"
        description="Usage history is unavailable on this device. Try again."
        onRetry={() => void query.refetch()}
      />
    );
  else if (!summary) results = <LoadingState label="Loading usage" variant="table" />;
  else if (!summary.totals.turns)
    results = (
      <ContentNotice
        icon={BarChart3}
        title={report?.rows.length ? "No usage for this selection" : "No usage recorded yet"}
        description={
          report?.rows.length
            ? "Try another agent, harness, or time range."
            : "Run an agent on this desktop to start tracking. Earlier turns won’t appear here."
        }
      />
    );
  else
    results = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto">
        <UsageStats totals={summary.totals} />
        <section aria-label="Usage over time" className="min-w-0 shrink-0 space-y-4">
          <div className="space-y-1">
            <Heading level={2} variant="title">
              {days === 1 ? "Hourly" : "Daily"} {metricHeadings[mode]}
            </Heading>
            {period && <p className="text-xs text-muted-foreground">{period}</p>}
          </div>
          <UsageChart buckets={summary.buckets} models={summary.models} mode={mode} days={days} />
        </section>
        <UsageBreakdown models={summary.models} />
      </div>
    );

  return (
    <PageSection>
      <UsageFilters
        agents={agents}
        report={report}
        days={days}
        mode={mode}
        filters={filters}
        onDaysChange={onDaysChange}
        onModeChange={onModeChange}
        onFiltersChange={onFiltersChange}
      />
      {results}
    </PageSection>
  );
}
