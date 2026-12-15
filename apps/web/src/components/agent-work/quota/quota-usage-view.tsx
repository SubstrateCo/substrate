import type {
  AgentQuotaView,
  QuotaFailure,
  QuotaMeter,
  QuotaPool,
} from "@substrate/contracts/harness-runtime";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { RecordSection } from "@/components/layout/record-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/timing/use-now";
import {
  quotaManageUrl,
  quotaMeterLabel,
  quotaMeterValue,
  quotaPoolLabel,
  quotaResetPassed,
} from "@/lib/agent-work/quota";
import { ArrowUpRight, CircleAlert, Gauge, TriangleAlert } from "lucide-react";

function MeterBadge({ status }: { status?: QuotaMeter["status"] }) {
  if (status !== "exceeded" && status !== "warning") return null;
  return (
    <Tag tone="warning" icon={<TriangleAlert aria-hidden="true" className="size-3" />}>
      {status === "exceeded" ? "Limit reached" : "Near limit"}
    </Tag>
  );
}

function poolState(state?: QuotaPool["state"]) {
  if (state === "available") return "Available";
  if (state === "exhausted") return "Allowance exhausted";
  return state ? "Unavailable" : "Availability not reported";
}

function MeterRow({ meter, now }: { meter: QuotaMeter; now: number }) {
  const status = meter.status;
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{quotaMeterLabel(meter)}</span>
        <MeterBadge status={status} />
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
            <span className="block">Reset time passed. Waiting for a new provider report.</span>
          )}
        </span>
      )}
    </li>
  );
}

export function QuotaUsageView({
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
  const stoppedPool = quota?.pools.find((pool) => pool.poolId === failure?.poolId);
  const stoppedMeter = stoppedPool?.meters.find((meter) => meter.meterId === failure?.meterId);
  let content = (
    <ContentNotice
      variant="compact"
      icon={Gauge}
      title="No usage data reported"
      description="This harness or account does not currently report its allowances. A limit notice can still appear when a request stops."
    />
  );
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
  else if (quota?.pools.length) content = <QuotaPools quota={quota} now={now} />;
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
          {failure.resetsAt ? (
            <span className="block">
              Provider reset: <Timestamp value={failure.resetsAt} format="datetime" />. Retry when
              usage is available.
            </span>
          ) : (
            <span className="block">The provider did not report when you can retry.</span>
          )}
        </InlineNotice>
      )}
      {content}
    </div>
  );
}

function QuotaPools({ quota, now }: { quota: AgentQuotaView; now: number }) {
  return (
    <>
      {quota.pools.map((pool) => {
        const url = quotaManageUrl(pool.url);
        const state = pool.state;
        return (
          <RecordSection key={pool.poolId} title={quotaPoolLabel(pool)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{poolState(state)}</span>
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
                <MeterRow key={meter.meterId} meter={meter} now={now} />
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
}
