import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useEffect, useMemo, type ReactNode } from "react";

import { UsageBreakdown } from "./usage-breakdown";
import { UsageChart } from "./usage-chart";
import { UsageFilters } from "./usage-filters";
import {
  cacheReadShare,
  formatCost,
  formatCount,
  mergeDeviceUsageReports,
  selectUsageDevices,
  summarizeUsage,
  tokenLabel,
  type DeviceUsageReport,
  type UsageDays,
  type UsageDeviceOption,
  type UsageFilters as UsageFilterValue,
  type UsageGroupBy,
  type UsageMode,
  type UsageTotals,
} from "./usage-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSection } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatShortDate } from "@/lib/format/date";
import { localWorkEnabled, usageOptions } from "@/queries/agent-work/bridge/local";
import { useDeviceRuntime } from "@/queries/device/hooks";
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
  groupBy = "model",
  filters,
  modelColors,
  deviceColors,
  onColorsChange,
  onDeviceColorsChange,
  onDaysChange,
  onModeChange,
  onGroupByChange,
  onFiltersChange,
}: {
  agents: AgentConfiguration[];
  deviceId?: string;
  initialAgentId?: string;
  days: UsageDays;
  mode: UsageMode;
  groupBy?: UsageGroupBy;
  filters: UsageFilterValue;
  modelColors: Map<string, string>;
  deviceColors?: Map<string, string>;
  onColorsChange: (colors: Map<string, string>) => void;
  onDeviceColorsChange?: (colors: Map<string, string>) => void;
  onDaysChange: (days: UsageDays) => void;
  onModeChange: (mode: UsageMode) => void;
  onGroupByChange?: (groupBy: UsageGroupBy) => void;
  onFiltersChange: (filters: UsageFilterValue) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const runtime = useDeviceRuntime();
  const orgDevices = useMemo<UsageDeviceOption[]>(
    () =>
      runtime.devices
        .filter((device) => !device.revokedAt && device.organizationIds.includes(organizationId))
        .map((device) => ({
          deviceId: device.deviceId,
          name: device.customName ?? device.reportedName,
          online: device.online,
        })),
    [organizationId, runtime.devices],
  );
  const multiDevice = orgDevices.length > 0;
  const selectedDevices = useMemo(
    () => (multiDevice ? selectUsageDevices(orgDevices, filters.device) : []),
    [filters.device, multiDevice, orgDevices],
  );
  const deviceNames = useMemo(
    () => new Map(orgDevices.map((device) => [device.deviceId, device.name])),
    [orgDevices],
  );

  const singleQuery = useQuery({
    ...usageOptions(userId, organizationId, days, deviceId),
    enabled: !multiDevice && localWorkEnabled(userId, organizationId, deviceId, initialAgentId),
  });
  const multiQueries = useQueries({
    queries: selectedDevices.map((device) => ({
      ...usageOptions(userId, organizationId, days, device.deviceId),
      enabled: multiDevice && localWorkEnabled(userId, organizationId, device.deviceId),
    })),
  });

  const deviceReports: Array<{ deviceId: string; report: NonNullable<typeof singleQuery.data> }> =
    [];
  for (let index = 0; index < selectedDevices.length; index++) {
    const data = multiQueries[index]?.data;
    if (data) deviceReports.push({ deviceId: selectedDevices[index]!.deviceId, report: data });
  }

  const reachableDevices = selectedDevices.filter((device) =>
    localWorkEnabled(userId, organizationId, device.deviceId),
  );
  const offlineDevices = selectedDevices.filter(
    (device) => !localWorkEnabled(userId, organizationId, device.deviceId),
  );
  const failedQueries = selectedDevices
    .map((device, index) => ({ device, query: multiQueries[index] }))
    .filter(({ query }) => Boolean(query?.isError && !query.data));
  const multiPending = multiQueries.some(
    (query, index) =>
      localWorkEnabled(userId, organizationId, selectedDevices[index]!.deviceId) &&
      query.isPending &&
      !query.data,
  );

  let report: DeviceUsageReport | undefined;
  if (!multiDevice) report = singleQuery.data;
  else if (deviceReports.length > 0) report = mergeDeviceUsageReports(deviceReports);

  const effectiveGroupBy: UsageGroupBy = multiDevice && orgDevices.length > 1 ? groupBy : "model";
  const activeColors = effectiveGroupBy === "device" ? (deviceColors ?? modelColors) : modelColors;
  const summary = report
    ? summarizeUsage(report, filters, activeColors, {
        groupBy: effectiveGroupBy,
        deviceNames,
      })
    : undefined;
  const colors = summary?.modelColors;
  useEffect(() => {
    if (!colors || colors.size <= activeColors.size) return;
    if (effectiveGroupBy === "device") onDeviceColorsChange?.(colors);
    else onColorsChange(colors);
  }, [activeColors, colors, effectiveGroupBy, onColorsChange, onDeviceColorsChange]);

  const first = report?.buckets[0];
  const last = report?.buckets.at(-1);
  let period: string | undefined;
  if (first !== undefined && last !== undefined) {
    period = `${formatShortDate(first)} – ${formatShortDate(last)}`;
    if (formatShortDate(first) === formatShortDate(last)) period = formatShortDate(last);
  }

  if (!multiDevice && !localWorkEnabled(userId, organizationId, deviceId, initialAgentId))
    return (
      <ContentNotice
        icon={Laptop}
        title="Usage stays on the desktop that ran the agent"
        description="Open Usage in the desktop app on the agent’s home device to see its history."
      />
    );

  const retryFailed = () => {
    if (!multiDevice) {
      void singleQuery.refetch();
      return;
    }
    for (const { query } of failedQueries) void query?.refetch();
  };

  let results: ReactNode;
  if (multiDevice && selectedDevices.length === 0)
    results = (
      <ContentNotice
        icon={BarChart3}
        title="No devices match this filter"
        description="Include at least one device to see usage history."
      />
    );
  else if (multiDevice && reachableDevices.length === 0)
    results = (
      <ContentNotice
        icon={Laptop}
        title="No connected devices for usage history"
        description="Connect a selected device to view its usage history."
      />
    );
  else if (
    !report &&
    (multiDevice ? failedQueries.length > 0 && !multiPending : singleQuery.isError)
  )
    results = (
      <ErrorState
        title="Couldn’t load usage"
        description={
          multiDevice
            ? "Usage history is unavailable from the selected devices. Try again."
            : "Usage history is unavailable on this device. Try again."
        }
        onRetry={retryFailed}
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
            ? "Try another device, agent, harness, or time range."
            : "Run an agent on a connected device to start tracking. Earlier turns won’t appear here."
        }
      />
    );
  else
    results = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto">
        {multiDevice && (offlineDevices.length > 0 || failedQueries.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Showing usage from {deviceReports.length} of {selectedDevices.length} devices.
              {offlineDevices.length > 0 &&
                ` Offline: ${offlineDevices.map((device) => device.name).join(", ")}.`}
              {failedQueries.length > 0 &&
                ` Unavailable: ${failedQueries.map(({ device }) => device.name).join(", ")}.`}
            </span>
            {failedQueries.length > 0 && (
              <Button type="button" variant="ghost" size="xs" onClick={retryFailed}>
                Retry
              </Button>
            )}
          </div>
        )}
        <UsageStats totals={summary.totals} />
        <section aria-label="Usage over time" className="min-w-0 shrink-0 space-y-4">
          <div className="space-y-1">
            <Heading level={2} variant="title">
              {days === 1 ? "Hourly" : "Daily"} {metricHeadings[mode]}
              {effectiveGroupBy === "device" ? " by device" : ""}
            </Heading>
            {period && <p className="text-xs text-muted-foreground">{period}</p>}
          </div>
          <UsageChart
            buckets={summary.buckets}
            models={summary.models}
            mode={mode}
            days={days}
            groupBy={effectiveGroupBy}
          />
        </section>
        <UsageBreakdown models={summary.models} groupBy={effectiveGroupBy} />
      </div>
    );

  return (
    <PageSection>
      <UsageFilters
        agents={agents}
        devices={orgDevices}
        report={report}
        days={days}
        mode={mode}
        groupBy={effectiveGroupBy}
        filters={filters}
        onDaysChange={onDaysChange}
        onModeChange={onModeChange}
        onGroupByChange={onGroupByChange}
        onFiltersChange={onFiltersChange}
      />
      {results}
    </PageSection>
  );
}
