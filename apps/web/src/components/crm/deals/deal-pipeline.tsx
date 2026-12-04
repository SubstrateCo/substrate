import { Link } from "@tanstack/react-router";

import type { listDeals, getPipeline } from "@/api/crm/requests";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Board, BoardCard, BoardColumn, boardCardTarget } from "@/components/layout/board";
import { dealAmount } from "@/components/records/record-kinds";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { crmLink } from "@/lib/navigation/record-links";
import { cn } from "cn";
import { Handshake, Plus } from "lucide-react";

export type PipelineDeal = Pick<
  Awaited<ReturnType<typeof listDeals>>[number],
  "entityId" | "title" | "stageId" | "outcome" | "amount" | "currency"
>;

export function DealPipeline({
  stages,
  deals,
  onCreate,
}: {
  stages: Pick<Awaited<ReturnType<typeof getPipeline>>[number], "id" | "name">[];
  deals: PipelineDeal[];
  onCreate?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  if (deals.length === 0)
    return (
      <ContentNotice
        icon={Handshake}
        title="No open deals"
        description="Create a deal to track a customer pursuit through your pipeline."
        action={
          onCreate && (
            <Button onClick={onCreate}>
              <Plus aria-hidden />
              New deal
            </Button>
          )
        }
      />
    );
  return (
    <Board aria-label="Deals pipeline">
      {stages.map((stage) => {
        const rows = deals.filter((deal) => deal.stageId === stage.id && deal.outcome === "open");
        return (
          <BoardColumn
            key={stage.id}
            label={stage.name}
            listLabel={`${stage.name} deals`}
            count={rows.length}
            empty={rows.length ? undefined : "No deals in this stage"}
          >
            {rows.map((deal) => (
              <BoardCard key={deal.entityId}>
                <Link
                  {...crmLink(organizationId, "deals", deal.entityId)}
                  resetScroll={false}
                  className={cn(boardCardTarget, "block wrap-anywhere")}
                >
                  {deal.title}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {dealAmount(deal.amount, deal.currency)}
                </span>
              </BoardCard>
            ))}
          </BoardColumn>
        );
      })}
    </Board>
  );
}

export function DealPipelineLoading() {
  return (
    <div role="status" aria-label="Loading deals" className="flex min-h-0 flex-1">
      <Board aria-hidden="true">
        {[0, 1, 2].map((key) => (
          <BoardColumn
            key={key}
            label={<SkeletonText width="6rem" />}
            listLabel=""
            count={<SkeletonText width="1rem" />}
          >
            <BoardCard>
              <SkeletonText width="9rem" />
              <SkeletonText width="5rem" className="text-xs" />
            </BoardCard>
          </BoardColumn>
        ))}
      </Board>
    </div>
  );
}
