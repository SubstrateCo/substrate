import type { AgentQuotaView, QuotaFailure, QuotaPool } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { RecordSection } from "@/components/layout/record-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import {
  quotaManageUrl,
  quotaMeterLabel,
  quotaMeterValue,
  quotaPoolLabel,
  quotaResetPassed,
  separateCreditBalance,
} from "@/lib/agent-work/quota";
import { agentLink } from "@/lib/navigation/record-links";
import { agentStatusOptions } from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import { ArrowRight, ArrowUpRight, CircleAlert, Gauge, TriangleAlert } from "lucide-react";

function poolState(state?: QuotaPool["state"]) {
  if (state === "available") return "Available";
  if (state === "exhausted") return "Allowance exhausted";
  return state ? "Unavailable" : "Availability not reported";
}

function QuotaUsageView({
  quota,
  failure,
  loading,
  failed,
}: {
  quota?: AgentQuotaView | null;
  failure?: QuotaFailure;
  loading: boolean;
  failed: boolean;
}) {
  const now = useNow(Boolean(quota), 60_000);
  const stoppedMeter = quota?.pools
    .find((pool) => pool.poolId === failure?.poolId)
    ?.meters.find((meter) => meter.meterId === failure?.meterId);
  let content: ReactNode;
  if (loading) content = <ContentNotice variant="compact" icon={Gauge} title="Checking usage…" />;
  else if (failed)
    content = (
      <ContentNotice
        variant="compact"
        icon={CircleAlert}
        title="Usage is unavailable"
        description="We couldn’t read the latest allowances. This does not change your work."
      />
    );
  else if (quota?.pools.length)
    content = (
      <>
        {quota.pools.map((pool) => {
          const url = quotaManageUrl(pool.url);
          const separate = separateCreditBalance(pool, quota);
          return (
            <RecordSection key={pool.poolId} title={quotaPoolLabel(pool)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {separate
                    ? "Credits are separate from your plan allowance."
                    : poolState(pool.state)}
                </span>
                {url && (
                  <Button asChild variant="link" size="sm" touchTarget="coarse">
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      Manage usage <ArrowUpRight aria-hidden="true" />
                    </a>
                  </Button>
                )}
              </div>
              {pool.description && (
                <p className="text-sm text-muted-foreground">{pool.description}</p>
              )}
              <ul className="divide-y">
                {pool.meters.map((meter) => (
                  <li key={meter.meterId} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">{quotaMeterLabel(meter)}</span>
                      {!separate && (meter.status === "exceeded" || meter.status === "warning") && (
                        <Tag
                          tone="warning"
                          icon={<TriangleAlert aria-hidden="true" className="size-3" />}
                        >
                          {meter.status === "exceeded" ? "Limit reached" : "Near limit"}
                        </Tag>
                      )}
                    </div>
                    <span className="text-sm tabular-nums">{quotaMeterValue(meter)}</span>
                    {meter.usedPercent !== undefined && (
                      <Progress
                        value={Math.min(100, meter.usedPercent)}
                        aria-label={quotaMeterLabel(meter)}
                        aria-valuetext={quotaMeterValue(meter)}
                      />
                    )}
                    {meter.resetsAt && (
                      <span className="text-xs text-muted-foreground">
                        Provider reset: <Timestamp value={meter.resetsAt} format="datetime" />
                        {quotaResetPassed(meter.resetsAt, now) && (
                          <span className="block">
                            Reset time passed. Waiting for a new provider report.
                          </span>
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </RecordSection>
          );
        })}
        <p className="text-xs text-muted-foreground">
          Last reported <Timestamp value={quota.receivedAt} format="datetime" />. Reset times are
          provider estimates, not confirmation that usage is available.
        </p>
      </>
    );
  else
    content = (
      <ContentNotice
        variant="compact"
        icon={Gauge}
        title="No usage data reported"
        description="This harness or account does not currently report its allowances. A limit notice can still appear when a request stops."
      />
    );
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Account allowances are shared across sessions. Each limit is shown separately.
      </p>
      {failure && (
        <InlineNotice icon={TriangleAlert} tone="warning">
          <span className="block font-medium">
            {stoppedMeter
              ? `This request stopped at: ${quotaMeterLabel(stoppedMeter)}.`
              : "This request stopped at a usage limit."}
          </span>
          <span className="block">
            {failure.resetsAt ? (
              <>
                Provider reset: <Timestamp value={failure.resetsAt} format="datetime" />. Retry when
                usage is available.
              </>
            ) : (
              "The provider did not report when you can retry."
            )}
          </span>
        </InlineNotice>
      )}
      {content}
    </div>
  );
}

export function QuotaUsage({
  agentId,
  warning = false,
  failure,
  label = "Usage",
}: {
  agentId: string;
  warning?: boolean;
  failure?: QuotaFailure;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const { userId, organizationId } = useWorkspaceScope();
  const live = useRealtimeLive(organizationId);
  const status = useQuery({
    ...agentStatusOptions(userId, organizationId, live),
    enabled: open,
    meta: { refreshError: "Couldn’t refresh account usage" },
  });
  const quota = status.data?.find((entry) => entry.userAgentId === agentId)?.quota;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="xs" touchTarget="coarse">
          {warning ? <TriangleAlert aria-hidden="true" /> : <Gauge aria-hidden="true" />}
          {label}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Account usage</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <QuotaUsageView
              quota={quota}
              failure={failure}
              loading={status.isPending}
              failed={status.isError && !status.data}
            />
            <Button asChild variant="link" size="sm">
              <Link
                {...agentLink(organizationId, undefined, {
                  section: "usage",
                  agentFilter: agentId,
                })}
                onClick={() => setOpen(false)}
              >
                View agent usage <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </DialogBody>
        </DialogContent>
      )}
    </Dialog>
  );
}

export function QuotaLimit({ agentId, failure }: { agentId: string; failure: QuotaFailure }) {
  return (
    <span role="status" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="inline-flex items-center gap-1.5 font-medium text-warning-text">
        <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
        Usage limit reached
      </span>
      {failure.resetsAt && (
        <span className="text-muted-foreground">
          Provider reset: <Timestamp value={failure.resetsAt} format="datetime" />
        </span>
      )}
      <QuotaUsage agentId={agentId} failure={failure} label="View usage" />
    </span>
  );
}
