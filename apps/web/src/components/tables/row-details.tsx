import { atLeast } from "@substrate/contracts/access/levels";
import { cellReferences } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { cellText } from "./cell-value";
import { RecordTags } from "./record-cell";
import type { TableDetail } from "./types";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/error-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { PageSheet, PageSheetHeader, PageSheetBody } from "@/components/layout/page-sheet";
import { Property } from "@/components/layout/record-section";
import { RecordActivity } from "@/components/records/record-activity";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordProperties,
} from "@/components/records/record-detail-layout";
import { RelatedPanel } from "@/components/records/related-panel";
import { tableLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { tableRowQueryOptions } from "@/queries/tables/options";

export function RowDetails({
  organizationId,
  rowId,
  detail,
  onClose,
}: {
  organizationId: string;
  rowId: string;
  detail: TableDetail;
  onClose: () => void;
}) {
  return (
    <PageSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label="Table row"
    >
      <RowDetailsContent organizationId={organizationId} rowId={rowId} detail={detail} />
    </PageSheet>
  );
}

export function RowDetailsContent({
  organizationId,
  rowId,
  detail,
}: {
  organizationId: string;
  rowId: string;
  detail: TableDetail;
}) {
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const state = resourceState(row);
  const data = state.data;
  const sectionsPending = useRecordSectionsPending(organizationId, rowId, false);
  if (data && sectionsPending) return <RecordDetailLoading label="row" />;
  return (
    <>
      {state.status === "loading" && <RecordDetailLoading label="row" />}
      {!data && state.error && (
        <>
          <PageSheetHeader title={detail.table.name} />
          <PageSheetBody>
            <ErrorState
              title="Could not open row"
              description={actionErrorMessage(state.error, "This row is unavailable.")}
              onRetry={state.status === "error" ? () => void row.refetch() : undefined}
            />
          </PageSheetBody>
        </>
      )}
      {data && (
        <RecordDetailLayout
          name={data.title}
          archived={false}
          tools={{ link: tableLink(organizationId, detail.table.entityId, rowId) }}
          notice={
            state.status === "stale" && (
              <StaleNotice
                className="px-4 pt-4"
                title="Could not refresh row"
                onRetry={() => void row.refetch()}
              />
            )
          }
          properties={
            <RecordProperties>
              <Property label="Table">
                <Link
                  {...tableLink(organizationId, detail.table.entityId)}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {detail.table.name}
                </Link>
              </Property>
              <Property label="Row">
                <span>{rowId}</span>
              </Property>
              {detail.table.columns.map((column) => (
                <Property key={column.id} label={column.name}>
                  {column.type === "record" ? (
                    <RecordTags references={cellReferences(data.values[column.id])} linked />
                  ) : (
                    <span>{cellText(column, data.values[column.id], detail.actors)}</span>
                  )}
                </Property>
              ))}
            </RecordProperties>
          }
        >
          <RecordAttachments
            entityType="table_row"
            entityId={rowId}
            canEdit={atLeast(detail.table.level, "edit")}
          />
          <RecordDiscussion entityId={rowId} />
          <RelatedPanel
            entityId={rowId}
            structure={false}
            canEdit={atLeast(detail.table.level, "edit")}
          />
          <WorkDiscussions entityId={rowId} label="Linked messages" />
          <RecordActivity entityId={rowId} />
        </RecordDetailLayout>
      )}
    </>
  );
}
