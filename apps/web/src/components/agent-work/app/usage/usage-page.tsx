import type { AgentConfiguration } from "@substrate/contracts/agents";
import { harnessKinds } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { UsageBreakdown } from "./usage-breakdown";
import { UsageChart } from "./usage-chart";
import {
  cacheReadShare,
  formatCost,
  formatCount,
  summarizeUsage,
  tokenLabel,
  type UsageDays,
  type UsageFilters,
  type UsageMode,
  type UsageTotals,
} from "./usage-summary";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { DevicePicker } from "@/components/devices/device-picker";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar, type FilterField, type FilterValue } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageBody, PageSection, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { formatShortDate } from "@/lib/format/date";
import { localWorkEnabled, usageOptions } from "@/queries/agent-work/bridge/local";
import { useDeviceTarget } from "@/queries/device/hooks";
import { BarChart3, Bot, CalendarDays, Laptop, Layers, X } from "lucide-react";

const ranges = [
  { value: "1", label: "24h" },
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
] as const;
const modes = [
  { value: "costUsd", label: "Cost" },
  { value: "tokens", label: "Tokens" },
  { value: "turns", label: "Turns" },
] as const;
function UsageStats({ totals }: { totals: UsageTotals }) {
  const share = cacheReadShare(totals);
  return (
    <dl className="grid grid-cols-2 gap-4 border-y py-4 @3xl:grid-cols-4">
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

export function UsagePage({
  agents,
  initialAgentId,
}: {
  agents: AgentConfiguration[];
  initialAgentId?: string;
}) {
  return (
    <UsagePageContent
      key={initialAgentId ?? "all"}
      agents={agents}
      initialAgentId={initialAgentId}
    />
  );
}

function UsagePageContent({
  agents,
  initialAgentId,
}: {
  agents: AgentConfiguration[];
  initialAgentId?: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useDeviceTarget(organizationId, undefined, initialAgentId);
  const targetId = target.kind === "device" ? target.device.deviceId : undefined;
  const desktop = useMinWidth("md");
  const [days, setDays] = useState<UsageDays>(7);
  const [mode, setMode] = useState<UsageMode>("costUsd");
  const [filters, setFilters] = useState<UsageFilters>(() =>
    initialAgentId ? { agent: { operator: "is", values: [initialAgentId] } } : {},
  );
  const query = useQuery(usageOptions(userId, organizationId, days, targetId));
  const report = query.data;
  const summary = report ? summarizeUsage(report, filters) : undefined;
  const fields: FilterField<"agent" | "harness" | "range">[] = [
    {
      id: "agent",
      label: "Agent",
      icon: Bot,
      kind: "option",
      operators: ["is", "is not"],
      options: [
        ...actorFilterOptions(
          agents.map((agent) => ({
            type: "agent" as const,
            entityId: agent.id,
            name: agent.name,
            avatar: agent.avatar,
          })),
        ),
        ...[...new Set(report?.rows.map((row) => row.userAgentId) ?? [])]
          .values()
          .filter((id) => !agents.some((agent) => agent.id === id))
          .map((id) => ({
            value: id,
            label: "Former agent",
            detail: id,
            icon: <Bot aria-hidden="true" className="size-3.5" />,
          }))
          .toArray(),
      ],
    },
    {
      id: "harness",
      label: "Harness",
      icon: Layers,
      kind: "option",
      operators: ["is", "is not"],
      options: [
        ...harnessKinds.map((harness) => ({
          value: harness,
          label: harnessLabel(harness),
          icon: <HarnessIcon harness={harness} compact />,
        })),
        ...[...new Set(report?.rows.map((row) => row.harness ?? "") ?? [])]
          .values()
          .filter((harness) => !harnessKinds.some((known) => known === harness))
          .map((harness) => ({
            value: harness,
            label: harness || "Unknown harness",
            icon: <Layers aria-hidden="true" className="size-3.5" />,
          }))
          .toArray(),
      ],
    },
  ];
  if (!desktop)
    fields.push({
      id: "range",
      label: "Range",
      icon: CalendarDays,
      kind: "option",
      required: true,
      options: [
        { value: "1", label: "24 hours" },
        { value: "7", label: "7 days" },
        { value: "30", label: "30 days" },
        { value: "90", label: "90 days" },
      ],
    });
  const filterValue: FilterValue<"agent" | "harness" | "range"> = {
    ...filters,
    range: { operator: "is", values: [`${days}`] },
  };
  const changeFilters = (value: FilterValue<"agent" | "harness" | "range">) => {
    const { range, ...selection } = value;
    setFilters(selection);
    const next = Number(range?.values[0]);
    if (next === 1 || next === 7) setDays(next);
    if (next === 30 || next === 90) setDays(next);
  };
  const clearFilters =
    filters.agent?.values.length || filters.harness?.values.length ? (
      <Button variant="disclosure" size="sm" onClick={() => setFilters({})}>
        <X aria-hidden="true" data-icon="inline-start" />
        Clear filters
      </Button>
    ) : null;
  const first = report?.buckets[0];
  const last = report?.buckets.at(-1);
  let period = "Usage over time";
  if (first !== undefined && last !== undefined) {
    period = `${formatShortDate(first)} – ${formatShortDate(last)}`;
    if (formatShortDate(first) === formatShortDate(last)) period = formatShortDate(last);
  }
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
      <div className="min-w-0 space-y-6">
        <UsageStats totals={summary.totals} />
        <section aria-label="Usage over time" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Heading level={2} variant="title">
              {period}
            </Heading>
            <SegmentedControl
              aria-label="Usage metric"
              value={mode}
              options={modes}
              onValueChange={setMode}
            />
          </div>
          <UsageChart buckets={summary.buckets} models={summary.models} mode={mode} days={days} />
        </section>
        <UsageBreakdown models={summary.models} />
      </div>
    );

  return (
    <>
      <PageHeader
        variant="page"
        title="Usage"
        actions={!initialAgentId && <DevicePicker organizationId={organizationId} />}
        leading={<PageMobileBackButton label="Back to agents" />}
      />
      <PageBody width="full">
        {!localWorkEnabled(userId, organizationId, targetId, initialAgentId) ? (
          <ContentNotice
            icon={Laptop}
            title="Usage stays on the desktop that ran the agent"
            description="Open Usage in the desktop app on the agent’s home device to see its history."
          />
        ) : (
          <PageSection>
            <PageToolbar
              filters={
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 @3xl:w-auto @3xl:flex-1 max-md:[&>[role=group]]:contents max-md:[&>[role=group]>div]:contents">
                  <FilterBar
                    aria-label="Usage filters"
                    fields={fields}
                    value={filterValue}
                    onValueChange={changeFilters}
                    clearable={false}
                  />
                  {!desktop && clearFilters}
                </div>
              }
              actions={
                desktop && (
                  <>
                    {clearFilters}
                    <SegmentedControl
                      aria-label="Usage time range"
                      value={`${days}`}
                      options={ranges}
                      onValueChange={(value) => {
                        const next = Number(value);
                        if (next === 1 || next === 7) setDays(next);
                        if (next === 30 || next === 90) setDays(next);
                      }}
                    />
                  </>
                )
              }
            />
            {results}
          </PageSection>
        )}
      </PageBody>
    </>
  );
}
