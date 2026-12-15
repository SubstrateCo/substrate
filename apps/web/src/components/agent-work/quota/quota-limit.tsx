import type { QuotaFailure } from "@substrate/contracts/harness-runtime";

import { QuotaUsage } from "./quota-usage";
import { Timestamp } from "@/components/time/timestamp";
import { TriangleAlert } from "lucide-react";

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
