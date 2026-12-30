import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { HarnessKind, QuotaMeter, QuotaPool } from "@substrate/contracts/harness-runtime";

import { useState } from "react";

import { UsageAccount } from "./usage-account";
import {
  type LimitsGroup,
  type LimitsStatus,
  limitsMeterTone,
  limitsMeterWarning,
  limitsRemainingPercent,
  limitsResetLabel,
} from "./usage-limits-data";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { useNow } from "@/hooks/timing/use-now";
import {
  quotaMeterLabel,
  quotaMeterValue,
  quotaPoolLabel,
  separateCreditBalance,
} from "@/lib/agent-work/quota";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import type { ResourceState, ResourceStatus } from "@/lib/resource-state";
import { cn } from "cn";
import { ChevronRight, Gauge, Laptop, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";

const percentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function LimitsMeter({ meter, pool, now }: { meter: QuotaMeter; pool: QuotaPool; now: number }) {
  const remaining = limitsRemainingPercent(meter);
  const warning = limitsMeterWarning(meter, pool.state === "exhausted");
  const tone = limitsMeterTone(meter, pool.state === "exhausted");
  const label = quotaMeterLabel(meter);
  const value = quotaMeterValue(meter);
  const display = remaining === null ? value : `${percentFormat.format(remaining)}% left`;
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
        title={value}
      >
        {display}
      </span>
      <div className="col-span-2 min-w-0 @xl:col-span-5">
        {remaining !== null ? (
          <Progress
            value={remaining}
            tone={tone}
            aria-label={`${label} remaining`}
            aria-valuetext={display}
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
  loadingHarnesses?: ReadonlySet<HarnessKind>;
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

function ReportTime({ status }: { status?: LimitsStatus }) {
  if (!status?.quota?.pools.length) return null;
  return (
    <span>
      {status.local ? "Checked" : "Reported"}{" "}
      <Timestamp value={status.quota.receivedAt} format="datetime" />
    </span>
  );
}

function LimitsReport({
  group,
  status,
  singlePool,
  now,
}: {
  group: LimitsGroup;
  status: LimitsStatus | undefined;
  singlePool: QuotaPool | undefined;
  now: number;
}) {
  const multiple = group.reports.length > 1;
  const offline = status?.device && !status.device.online;
  const quota = status?.quota;
  return (
    <div className="space-y-2 px-3">
      {(multiple || offline) && (
        <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-muted-foreground">
          {multiple && (
            <span className="inline-flex items-center gap-2">
              <Laptop aria-hidden="true" className="size-3" />
              {status?.local ? "This desktop" : status?.device?.name || "Desktop unavailable"}
              {status?.local && group.local?.accounts && (
                <UsageAccount accounts={group.local.accounts} />
              )}
            </span>
          )}
          <span className="ml-auto">
            {offline && (quota ? "Desktop offline · " : "Desktop offline")}
            {multiple && <ReportTime status={status} />}
          </span>
        </div>
      )}
      {quota?.pools.length ? (
        <div className="space-y-4">
          {quota.pools.map((pool) =>
            separateCreditBalance(pool, quota) ? (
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
  now,
  refreshing,
  onRefresh,
}: {
  group: LimitsGroup;
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const singleStatus = group.reports.length === 1 ? group.reports[0]?.status : undefined;
  const pools = singleStatus?.quota?.pools.filter(
    (pool) => !separateCreditBalance(pool, singleStatus.quota!),
  );
  const singlePool = pools?.length === 1 ? pools[0] : undefined;
  const hasReports = group.reports.some(({ status }) => status?.quota?.pools.length);
  const identity = (
    <>
      <HarnessIcon harness={group.harness} compact />
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left sm:flex-row sm:items-center sm:gap-3">
        <span className="font-medium">{harnessLabel(group.harness)}</span>
        {group.local?.accounts && <UsageAccount accounts={group.local.accounts} />}
      </span>
      {refreshing && <Spinner aria-label={`Loading ${harnessLabel(group.harness)} limits`} />}
    </>
  );
  return (
    <Card size="sm">
      <CardContent>
        <Collapsible open={hasReports && expanded} onOpenChange={setExpanded} asChild>
          <section aria-label={`${harnessLabel(group.harness)} limits`} className="@container">
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <Heading level={2} variant="inherit">
                  {hasReports ? (
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="row" size="row">
                        {identity}
                        <ChevronRight
                          aria-hidden="true"
                          className="size-4 text-muted-foreground group-aria-expanded/button:rotate-90"
                        />
                      </Button>
                    </CollapsibleTrigger>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2 px-2.5 py-2">{identity}</div>
                  )}
                </Heading>
              </div>
              {!hasReports && (
                <div className="flex shrink-0 items-center gap-2">
                  {!refreshing && (
                    <span
                      className="inline-flex items-center gap-2 text-xs text-warning-text"
                      title="Usage limits unavailable"
                    >
                      <TriangleAlert aria-hidden="true" className="size-4" />
                      <span className="sr-only sm:not-sr-only">Usage limits unavailable</span>
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={refreshing}
                    onClick={onRefresh}
                  >
                    <RefreshCw aria-hidden="true" />
                    Try again
                  </Button>
                </div>
              )}
            </div>
            <CollapsibleContent>
              <div className="divide-y border-t pt-4">
                {group.local?.refreshFailed && group.local.quota && (
                  <p className="px-3 pb-3 text-xs text-warning-text">
                    Couldn’t refresh local limits. Showing the last available limits.
                  </p>
                )}
                {group.local && !group.local.quota && hasReports && (
                  <div className="space-y-1 px-3 py-2 text-xs text-muted-foreground">
                    <p>Couldn’t refresh local limits. Any reports below are from the server.</p>
                  </div>
                )}
                {hasReports &&
                  group.reports.map(({ key, status }) => (
                    <LimitsReport
                      key={key}
                      group={group}
                      status={status}
                      singlePool={singlePool}
                      now={now}
                    />
                  ))}
              </div>
            </CollapsibleContent>
          </section>
        </Collapsible>
      </CardContent>
    </Card>
  );
}

export function UsageLimits({
  groups,
  catalog,
  statuses,
  refreshing,
  loadingHarnesses,
  onRefresh,
}: LimitsSource & { groups: LimitsGroup[] }) {
  const hasData = Boolean(statuses.data) || groups.some((group) => group.local);
  const now = useNow(hasData, 60_000);
  if (catalog === "error" || catalog === "unavailable" || (statuses.error && !hasData))
    return (
      <ErrorState
        title="Couldn’t load provider limits"
        description="Your latest allowance reports are unavailable."
        onRetry={onRefresh}
      />
    );
  if (!hasData || catalog === "loading")
    return <LoadingState label="Loading provider limits" variant="table" />;
  if (!groups.length)
    return (
      <ContentNotice
        icon={Gauge}
        title="No provider limits yet"
        description="Add an agent to see the allowances its harness reports."
      />
    );
  return (
    <div className="min-w-0 space-y-4">
      {(catalog === "stale" || statuses.error) && (
        <p className="text-sm text-muted-foreground">Couldn’t refresh server reports.</p>
      )}
      {groups.map((group) => (
        <LimitsGroupCard
          key={group.harness}
          group={group}
          now={now}
          refreshing={loadingHarnesses ? loadingHarnesses.has(group.harness) : refreshing}
          onRefresh={onRefresh}
        />
      ))}
    </div>
  );
}
