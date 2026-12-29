import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import {
  harnessKinds,
  type HarnessKind,
  type QuotaMeter,
  type QuotaPool,
} from "@substrate/contracts/harness-runtime";

import { useMemo, useState } from "react";

import { UsageAccount } from "./usage-account";
import {
  limitsDeviceGroups,
  limitsGroups,
  limitsMeterTone,
  limitsMeterWarning,
  limitsRemainingPercent,
  limitsResetLabel,
  summarizeDeviceLimits,
  type DeviceLimitsGroup,
  type DeviceLimitsMap,
  type LimitsFilters,
  type LimitsGroup,
  type LimitsGroupBy,
  type LimitsStatus,
  type LocalLimits,
} from "./usage-limits-data";
import type { UsageDeviceOption, UsageFilters } from "./usage-summary";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar, type FilterField } from "@/components/filters";
import { FilterPicker } from "@/components/filters/filter-picker";
import { withClause } from "@/components/filters/filter-value";
import type { OptionFilterField } from "@/components/filters/types";
import { PageToolbar } from "@/components/layout/page-layout";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Progress } from "@/components/ui/progress";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import {
  quotaMeterLabel,
  quotaMeterValue,
  quotaPoolLabel,
  separateCreditBalance,
} from "@/lib/agent-work/quota";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import type { ResourceState, ResourceStatus } from "@/lib/resource-state";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { cn } from "cn";
import {
  ChevronRight,
  Gauge,
  Laptop,
  Layers,
  LayoutGrid,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
  WifiOff,
} from "lucide-react";

const percentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

const limitGroupOptions = [
  { value: "harness", label: "Harness" },
  { value: "device", label: "Device" },
] as const;

const limitGroupSelectors: FilterField<"group">[] = [
  {
    id: "group",
    label: "Group by",
    icon: LayoutGrid,
    kind: "option",
    required: true,
    multiple: false,
    options: limitGroupOptions,
  },
];

function LimitsMeter({ meter, pool, now }: { meter: QuotaMeter; pool: QuotaPool; now: number }) {
  const remaining = limitsRemainingPercent(meter);
  const warning = limitsMeterWarning(meter, pool.state === "exhausted");
  const tone = limitsMeterTone(meter, pool.state === "exhausted");
  const label = quotaMeterLabel(meter);
  const reset = limitsResetLabel(meter.resetsAt, now);
  const unavailable =
    (pool.state !== undefined && pool.state !== "available" && pool.state !== "exhausted") ||
    meter.status === "unavailable";
  return (
    <li className="grid grid-cols-2 items-center gap-x-4 gap-y-2 py-2 @xl:grid-cols-12">
      <span className="min-w-0 text-sm font-medium @xl:col-span-2">{label}</span>
      <span
        className={cn(
          "text-right text-sm tabular-nums @xl:col-span-2 @xl:text-left",
          tone === "warning" && "text-warning-text",
          tone === "destructive" && "text-destructive",
        )}
        title={quotaMeterValue(meter)}
      >
        {remaining === null ? quotaMeterValue(meter) : `${percentFormat.format(remaining)}% left`}
      </span>
      <div className="col-span-2 min-w-0 @xl:col-span-5">
        {remaining !== null ? (
          <Progress
            value={remaining}
            tone={tone}
            aria-label={`${label} remaining`}
            aria-valuetext={`${percentFormat.format(remaining)}% left`}
          />
        ) : (
          <span className="text-xs text-muted-foreground">Percentage unavailable</span>
        )}
      </div>
      <span className="col-span-2 flex items-center justify-end gap-2 text-right text-xs text-muted-foreground @xl:col-span-3">
        <RotateCcw aria-hidden="true" className="size-3 shrink-0" />
        {reset}
      </span>
      {(warning || unavailable) && (
        <div className="col-span-2 flex flex-wrap items-center gap-2 @xl:col-span-12">
          {warning && (
            <Tag
              tone={tone === "destructive" ? "destructive" : "warning"}
              icon={<TriangleAlert aria-hidden="true" className="size-3" />}
            >
              {warning}
            </Tag>
          )}
          {unavailable && (
            <span className="text-xs text-muted-foreground">Availability not confirmed</span>
          )}
        </div>
      )}
    </li>
  );
}

export interface LimitsSource {
  catalog: ResourceStatus;
  statuses: ResourceState<AgentStatusView[]>;
  refreshing: boolean;
  onRefresh: () => void;
}

function LimitsPool({
  pool,
  singlePool,
  now,
}: {
  pool: QuotaPool;
  singlePool: QuotaPool | undefined;
  now: number;
}) {
  return (
    <div className="space-y-2">
      {(!singlePool || (pool.state && pool.state !== "available")) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!singlePool && (
            <Heading level={3} variant="label">
              {quotaPoolLabel(pool)}
            </Heading>
          )}
          {pool.state && pool.state !== "available" && (
            <span className="text-xs text-muted-foreground">
              {pool.state === "exhausted" ? "Allowance exhausted" : "Availability not confirmed"}
            </span>
          )}
        </div>
      )}
      {pool.meters.length ? (
        <ul>
          {pool.meters.map((meter) => (
            <LimitsMeter key={meter.meterId} meter={meter} pool={pool} now={now} />
          ))}
        </ul>
      ) : (
        <ContentNotice variant="inline" align="start" icon={Gauge} title="No limits reported" />
      )}
    </div>
  );
}

function LimitsReport({
  group,
  status,
  singleStatus,
  singlePool,
  showDeviceLabel,
  now,
}: {
  group: LimitsGroup;
  status: LimitsStatus | undefined;
  singleStatus: LimitsStatus | undefined;
  singlePool: QuotaPool | undefined;
  showDeviceLabel: boolean;
  now: number;
}) {
  const accounts = status?.accounts ?? (status?.local ? group.local?.accounts : undefined);
  return (
    <div className="space-y-2 px-3">
      {(showDeviceLabel || (status?.device && !status.device.online)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-muted-foreground">
          {showDeviceLabel && (
            <span className="inline-flex items-center gap-2">
              {status?.device?.online || status?.local ? (
                <Laptop aria-hidden="true" className="size-3" />
              ) : (
                <WifiOff aria-hidden="true" className="size-3" />
              )}
              {status?.device?.name || (status?.local ? "This desktop" : "Device unavailable")}
              {accounts && <UsageAccount accounts={accounts} />}
            </span>
          )}
          <span className="ml-auto">
            {status?.device &&
              !status.device.online &&
              (status.quota ? "Device offline · " : "Device offline")}
            {!singleStatus && !!status?.quota?.pools.length && (
              <>
                {status.local ? "Checked" : "Reported"}{" "}
                <Timestamp value={status.quota.receivedAt} format="datetime" />
              </>
            )}
          </span>
        </div>
      )}
      {status?.quota?.pools.length ? (
        <div className="space-y-4">
          {status.quota.pools.map((pool) =>
            separateCreditBalance(pool, status.quota!) ? (
              <div
                key={pool.poolId}
                className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
              >
                <span>{quotaMeterValue(pool.meters[0]!)}</span>
                <span>Credits are separate from your plan allowance.</span>
              </div>
            ) : (
              <LimitsPool key={pool.poolId} pool={pool} singlePool={singlePool} now={now} />
            ),
          )}
        </div>
      ) : (
        <ContentNotice
          variant="inline"
          align="start"
          icon={Gauge}
          title={status ? "No current limits from this desktop." : "Status unavailable"}
        />
      )}
    </div>
  );
}

function LimitsGroupCard({
  group,
  multiDevice,
  now,
  refreshing,
  onRefresh,
}: {
  group: LimitsGroup;
  multiDevice: boolean;
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const singleStatus = group.reports.length === 1 ? group.reports[0]?.status : undefined;
  const pools = singleStatus?.quota?.pools;
  const singlePool = pools?.length === 1 ? pools[0] : undefined;
  const showDeviceRow = group.reports.length > 1;
  const hasReports = group.reports.some(({ status }) => status?.quota?.pools.length);
  const singleAccounts =
    singleStatus?.accounts ?? (singleStatus?.local ? group.local?.accounts : undefined);
  return (
    <Card size="sm">
      <CardContent>
        <Collapsible defaultOpen asChild>
          <section aria-label={`${harnessLabel(group.harness)} limits`} className="@container">
            <Heading level={2} variant="inherit">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="row" size="row">
                  <HarnessIcon harness={group.harness} compact />
                  <span className="font-medium">{harnessLabel(group.harness)}</span>
                  {singlePool && (
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                      {quotaPoolLabel(singlePool)}
                    </span>
                  )}
                  {multiDevice && singleStatus?.device && (
                    <span className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
                      <Laptop aria-hidden="true" className="size-3 shrink-0" />
                      {singleStatus.device.name}
                    </span>
                  )}
                  {singleAccounts && <UsageAccount accounts={singleAccounts} />}
                  <span className="ml-auto inline-flex items-center gap-3 text-xs text-muted-foreground">
                    {!!singleStatus?.quota?.pools.length && (
                      <span>
                        {singleStatus.local ? "Checked" : "Reported"}{" "}
                        <Timestamp value={singleStatus.quota.receivedAt} format="datetime" />
                      </span>
                    )}
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 group-aria-expanded/button:rotate-90"
                    />
                  </span>
                </Button>
              </CollapsibleTrigger>
            </Heading>
            <CollapsibleContent>
              <div className="divide-y border-t pt-1">
                {group.local && !group.local.quota && hasReports && (
                  <div className="space-y-1 px-3 py-2 text-xs text-muted-foreground">
                    {group.local.accounts && <UsageAccount accounts={group.local.accounts} />}
                    <p>Couldn’t refresh local limits. Any reports below are from the server.</p>
                  </div>
                )}
                {!hasReports ? (
                  <div className="space-y-4 px-3 py-6">
                    {group.local?.accounts && <UsageAccount accounts={group.local.accounts} />}
                    <ContentNotice
                      variant="compact"
                      icon={Gauge}
                      title="Usage limits unavailable"
                      description={
                        group.local
                          ? "We couldn’t read limits from this desktop, and no saved reports are available."
                          : "This provider hasn’t reported any usage limits yet."
                      }
                      action={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={refreshing}
                          onClick={onRefresh}
                        >
                          <RefreshCw aria-hidden="true" />
                          {refreshing ? "Checking limits…" : "Try again"}
                        </Button>
                      }
                    />
                  </div>
                ) : (
                  group.reports.map(({ key, status }) => (
                    <LimitsReport
                      key={key}
                      group={group}
                      status={status}
                      singleStatus={singleStatus}
                      singlePool={singlePool}
                      showDeviceLabel={showDeviceRow}
                      now={now}
                    />
                  ))
                )}
              </div>
            </CollapsibleContent>
          </section>
        </Collapsible>
      </CardContent>
    </Card>
  );
}

function DeviceLimitsCard({ group, now }: { group: DeviceLimitsGroup; now: number }) {
  return (
    <Card size="sm">
      <CardContent>
        <Collapsible defaultOpen asChild>
          <section aria-label={`${group.deviceName} limits`} className="@container">
            <Heading level={2} variant="inherit">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="row" size="row">
                  {group.online ? (
                    <Laptop aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <WifiOff aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="font-medium">{group.deviceName}</span>
                  <Tag tone={group.online ? "success" : "default"}>
                    {group.online ? "Online" : "Offline"}
                  </Tag>
                  <span className="ml-auto inline-flex items-center gap-3 text-xs text-muted-foreground">
                    <span>
                      {group.reports.length} {group.reports.length === 1 ? "harness" : "harnesses"}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 group-aria-expanded/button:rotate-90"
                    />
                  </span>
                </Button>
              </CollapsibleTrigger>
            </Heading>
            <CollapsibleContent>
              <div className="divide-y border-t pt-1">
                {group.reports.map(({ harness, status, local }) => {
                  const pools = status?.quota?.pools;
                  const singlePool = pools?.length === 1 ? pools[0] : undefined;
                  const accounts =
                    status?.accounts ?? (status?.local ? local?.accounts : undefined);
                  return (
                    <div key={harness} className="space-y-2 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <HarnessIcon harness={harness} compact />
                          <span className="font-medium text-foreground">
                            {harnessLabel(harness)}
                          </span>
                          {singlePool && (
                            <span className="min-w-0 truncate">{quotaPoolLabel(singlePool)}</span>
                          )}
                          {accounts && <UsageAccount accounts={accounts} />}
                        </span>
                        {!!status?.quota?.pools.length && (
                          <span className="ml-auto">
                            {status.local ? "Checked" : "Reported"}{" "}
                            <Timestamp value={status.quota.receivedAt} format="datetime" />
                          </span>
                        )}
                      </div>
                      {pools?.length ? (
                        <div className="space-y-4">
                          {pools.map((pool) =>
                            separateCreditBalance(pool, status!.quota!) ? (
                              <div
                                key={pool.poolId}
                                className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
                              >
                                <span>{quotaMeterValue(pool.meters[0]!)}</span>
                                <span>Credits are separate from your plan allowance.</span>
                              </div>
                            ) : (
                              <LimitsPool
                                key={pool.poolId}
                                pool={pool}
                                singlePool={singlePool}
                                now={now}
                              />
                            ),
                          )}
                        </div>
                      ) : (
                        <ContentNotice
                          variant="inline"
                          align="start"
                          icon={Gauge}
                          title={
                            status ? "No current limits from this desktop." : "Status unavailable"
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </CollapsibleContent>
          </section>
        </Collapsible>
      </CardContent>
    </Card>
  );
}

export function UsageLimits({
  agents,
  groups: initialGroups,
  localAgents,
  localLimits,
  deviceLimits,
  catalog,
  statuses,
  refreshing,
  onRefresh,
  deviceFilter,
  onDeviceFilterChange,
}: LimitsSource & {
  agents: AgentConfiguration[];
  groups: LimitsGroup[];
  localAgents?: ReadonlySet<string>;
  localLimits?: ReadonlyMap<HarnessKind, LocalLimits>;
  deviceLimits?: DeviceLimitsMap;
  deviceFilter?: UsageFilters["device"];
  onDeviceFilterChange?: (clause: UsageFilters["device"]) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const runtime = useDeviceRuntime();
  const [localDeviceFilter, setLocalDeviceFilter] = useState<UsageFilters["device"]>();
  const [harnessFilter, setHarnessFilter] = useState<LimitsFilters["harness"]>();
  const [groupBy, setGroupBy] = useState<LimitsGroupBy>("harness");
  const local = initialGroups.some((group) => group.local);
  const now = useNow(Boolean(statuses.data) || local, 60_000);

  const activeDeviceFilter = onDeviceFilterChange ? deviceFilter : localDeviceFilter;
  const setActiveDeviceFilter = onDeviceFilterChange ?? setLocalDeviceFilter;
  const filters: LimitsFilters = {};
  if (activeDeviceFilter?.values.length) filters.device = activeDeviceFilter;
  if (harnessFilter?.values.length) filters.harness = harnessFilter;

  const devices = useMemo<UsageDeviceOption[]>(() => {
    const byId = new Map<string, UsageDeviceOption>();
    for (const device of runtime.devices) {
      if (!device.revokedAt && device.organizationIds.includes(organizationId)) {
        byId.set(device.deviceId, {
          deviceId: device.deviceId,
          name: device.customName ?? device.reportedName,
          online: device.online,
        });
      }
    }
    for (const status of statuses.data ?? []) {
      if (status.device && !byId.has(status.device.id)) {
        byId.set(status.device.id, {
          deviceId: status.device.id,
          name: status.device.name,
          online: status.device.online,
        });
      }
    }
    return [...byId.values()];
  }, [organizationId, runtime.devices, statuses.data]);

  if (
    catalog === "error" ||
    catalog === "unavailable" ||
    (statuses.error && !statuses.data && !local)
  )
    return (
      <ErrorState
        title="Couldn’t load provider limits"
        description="Your latest allowance reports are unavailable."
        onRetry={onRefresh}
      />
    );
  if ((!statuses.data && !local) || catalog === "loading")
    return <LoadingState label="Loading provider limits" variant="table" />;

  if (!initialGroups.length)
    return (
      <ContentNotice
        icon={Gauge}
        title="No provider limits yet"
        description="Add an agent to see the allowances its harness reports."
      />
    );

  const hasFilters = Boolean(filters.device?.values.length || filters.harness?.values.length);
  const groups = hasFilters
    ? limitsGroups(agents, statuses.data ?? [], localAgents, localLimits, filters, deviceLimits)
    : initialGroups;
  const deviceGroups = limitsDeviceGroups(
    agents,
    statuses.data ?? [],
    filters,
    localAgents,
    localLimits,
    deviceLimits,
  );
  const summary = summarizeDeviceLimits(deviceGroups);
  const multiDevice = devices.length > 1;
  const showToolbar = multiDevice || hasFilters;

  const filterFields: OptionFilterField<"device" | "harness">[] = [];
  if (devices.length > 0) {
    filterFields.push({
      id: "device",
      label: "Device",
      icon: Laptop,
      kind: "option",
      multiple: true,
      pluralLabel: "devices",
      operators: ["is", "is not"],
      options: devices.map((device) => ({
        value: device.deviceId,
        label: device.name,
        detail: device.online ? "Online" : "Offline",
        icon: device.online ? (
          <Laptop aria-hidden="true" className="size-3.5" />
        ) : (
          <WifiOff aria-hidden="true" className="size-3.5" />
        ),
      })),
    });
  }
  filterFields.push({
    id: "harness",
    label: "Harness",
    icon: Layers,
    kind: "option",
    multiple: true,
    pluralLabel: "harnesses",
    operators: ["is", "is not"],
    options: harnessKinds.map((harness) => ({
      value: harness,
      label: harnessLabel(harness),
      icon: <HarnessIcon harness={harness} compact />,
    })),
  });
  const activeFields = filterFields.filter((field) => filters[field.id]?.values.length);

  const updateFilters = (next: LimitsFilters) => {
    setActiveDeviceFilter(next.device);
    setHarnessFilter(next.harness);
  };

  let limitCards;
  if (!groups.length) {
    limitCards = (
      <ContentNotice
        icon={Gauge}
        title="No provider limits for this selection"
        description="Try another device or harness filter."
      />
    );
  } else if (groupBy === "device") {
    limitCards = deviceGroups.map((group) => (
      <DeviceLimitsCard key={group.key} group={group} now={now} />
    ));
  } else {
    limitCards = groups.map((group) => (
      <LimitsGroupCard
        key={group.harness}
        group={group}
        multiDevice={multiDevice}
        now={now}
        refreshing={refreshing}
        onRefresh={onRefresh}
      />
    ));
  }

  return (
    <div className="min-w-0 space-y-4">
      {showToolbar && (
        <PageToolbar
          filters={
            <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
              <FilterPicker
                fields={filterFields}
                value={filters}
                onClauseChange={(id, clause) => updateFilters(withClause(filters, id, clause))}
              />
              <FilterBar
                aria-label="Limits filters"
                fields={activeFields}
                value={filters}
                clearable={false}
                onValueChange={updateFilters}
              />
            </div>
          }
          actions={
            <FilterBar
              aria-label="Limits display"
              fields={limitGroupSelectors}
              value={{ group: { operator: "is", values: [groupBy] } }}
              clearable={false}
              onValueChange={(next) => {
                const selected = limitGroupOptions.find(
                  (option) => option.value === next.group?.values[0],
                );
                if (selected && selected.value !== groupBy) setGroupBy(selected.value);
              }}
            />
          }
        />
      )}
      {multiDevice && summary.totalDevices > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {summary.onlineDevices} of {summary.totalDevices}{" "}
            {summary.totalDevices === 1 ? "device" : "devices"} online
          </span>
          {summary.exhaustedCount > 0 && (
            <Tag tone="destructive" icon={<TriangleAlert aria-hidden="true" className="size-3" />}>
              {summary.exhaustedCount} at limit
            </Tag>
          )}
          {summary.warningCount > 0 && (
            <Tag tone="warning" icon={<TriangleAlert aria-hidden="true" className="size-3" />}>
              {summary.warningCount} near limit
            </Tag>
          )}
        </div>
      )}
      {(catalog === "stale" || statuses.error) && (
        <p className="text-sm text-muted-foreground">Couldn’t refresh server reports.</p>
      )}
      {limitCards}
    </div>
  );
}
