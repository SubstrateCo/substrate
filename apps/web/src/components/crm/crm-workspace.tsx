import { useNavigate } from "@tanstack/react-router";

import { memo } from "react";

import { CrmRecordSheet } from "./deals/deal-detail";
import { CrmSettings } from "./settings/crm-settings";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Board, BoardCard, BoardColumn, boardCardTarget } from "@/components/layout/board";
import { IntentLink } from "@/components/layout/intent-link";
import { PageContent, PageLayout, SectionSidebar } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import {
  RecordCollection,
  type RecordPipelineProps,
} from "@/components/records/collection/record-collection";
import type { RecordCollectionFilters } from "@/components/records/collection/record-collection-search";
import { dealAmount, type CrmSection } from "@/components/records/record-kinds";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { crmLink } from "@/lib/navigation/record-links";
import { pipelineDealLimit } from "@/queries/crm/options";
import { cn } from "cn";
import { Handshake, Plus, Settings } from "lucide-react";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

export function CrmWorkspace({
  section = "deals",
  recordId,
  filters,
}: {
  section?: CrmSection;
  recordId?: string;
  filters: RecordCollectionFilters;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/crm/" });
  const dismiss = usePanelReturn();
  return (
    <PageLayout id="crm" aria-label="CRM workspace">
      <SectionSidebar
        title="CRM"
        items={sections.map(({ value, label, icon }) => ({
          key: value,
          label,
          icon,
          link: { to: "/crm", search: { workspaceId: organizationId, section: value } },
          current: section === value,
        }))}
      />
      <PageContent className="@container">
        {section === "settings" ? (
          <CrmSettings />
        ) : (
          <RecordCollection
            kind="deals"
            filters={filters}
            onFiltersChange={(next) =>
              void navigate({
                search: (previous) => ({ ...previous, ...next }),
                replace: true,
                resetScroll: false,
              })
            }
            renderPipeline={(props) => <DealPipeline {...props} />}
            pipelineLoading={<DealPipelineLoading />}
          />
        )}
      </PageContent>
      <CrmRecordSheet
        record={section === "deals" && recordId ? { kind: "deal", entityId: recordId } : null}
        onClose={() => dismiss({ recordId: undefined })}
      />
    </PageLayout>
  );
}

function DealPipeline({ stages, board, onCreate }: RecordPipelineProps) {
  const { organizationId } = useWorkspaceScope();
  const { deals } = board;
  const byStage = Map.groupBy(deals, (deal) => deal.stageId);
  return (
    <>
      {deals.length === 0 ? (
        <ContentNotice
          icon={Handshake}
          title="No open deals"
          action={
            onCreate && (
              <Button onClick={onCreate}>
                <Plus aria-hidden />
                New deal
              </Button>
            )
          }
        />
      ) : (
        <Board aria-label="Deals pipeline">
          {stages.map((stage) => {
            // The board reads open deals only.
            const rows = byStage.get(stage.id) ?? [];
            return (
              <BoardColumn
                key={stage.id}
                label={stage.name}
                listLabel={`${stage.name} deals`}
                count={rows.length}
                empty={rows.length ? undefined : "No deals in this stage"}
              >
                {rows.map((deal) => (
                  <DealCard key={deal.entityId} deal={deal} organizationId={organizationId} />
                ))}
              </BoardColumn>
            );
          })}
        </Board>
      )}
      {board.truncated && (
        <p className="text-sm text-muted-foreground">
          The board shows the first {pipelineDealLimit.toLocaleString()} open deals. Search or use
          the list to find others.
        </p>
      )}
    </>
  );
}

type PipelineDeal = NonNullable<RecordPipelineProps["board"]>["deals"][number];

/** One deal card. A changed deal is a new object, so the other cards skip rendering. */
const DealCard = memo(function DealCard({
  deal,
  organizationId,
}: {
  deal: PipelineDeal;
  organizationId: string;
}) {
  return (
    <BoardCard>
      <IntentLink
        intent={{ organizationId, kind: "deal", id: deal.entityId }}
        {...crmLink(organizationId, "deals", deal.entityId)}
        resetScroll={false}
        className={cn(boardCardTarget, "block wrap-anywhere")}
      >
        {deal.title}
      </IntentLink>
      <span className="text-xs text-muted-foreground tabular-nums">
        {dealAmount(deal.amount, deal.currency)}
      </span>
    </BoardCard>
  );
});

function DealPipelineLoading() {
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
