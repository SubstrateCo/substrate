import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import { cellReferences } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import { actorNames, cellText } from "./grid/cell-value";
import { ReferenceNotes } from "./reference-notes";
import type { TableDetail } from "./types";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { Property, RecordSection } from "@/components/layout/record-section";
import { PageSheetHeader, PageSheetBody } from "@/components/layout/sheet/page-sheet";
import { RecordActivity } from "@/components/records/activity/record-activity";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordProperties,
} from "@/components/records/detail/record-detail-layout";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { tableLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useTableWrites } from "@/queries/tables/mutations";
import { tableRowQueryOptions } from "@/queries/tables/options";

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
  const { canEdit } = recordCapabilities("table", {
    level: detail.table.level,
    archived: detail.table.archived,
  });
  const names = useMemo(() => actorNames(detail.actors), [detail.actors]);
  const [expandedRow, setExpandedRow] = useState<string>();
  const writes = useTableWrites(organizationId, detail.table.entityId, () => {});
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
          archived={detail.table.archived}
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
              {detail.table.columns
                .filter((column) => !column.retired)
                .map((column) => (
                  <Property key={column.id} label={column.name}>
                    {column.type === "record" ? (
                      <ReferenceNotes
                        key={`${rowId}:${column.id}`}
                        references={cellReferences(data.values[column.id])}
                        row={data}
                        schemaVersion={detail.table.schemaVersion}
                        canEdit={canEdit}
                        pending={writes.mutation.isPending}
                        error={writes.mutation.error}
                        onStartEdit={writes.mutation.reset}
                        onSave={async (version, schemaVersion, entityId, note) => {
                          await writes.saveReferenceNote(
                            schemaVersion,
                            rowId,
                            version,
                            column.id,
                            entityId,
                            note,
                          );
                        }}
                      />
                    ) : (
                      <span>{cellText(column, data.values[column.id], names)}</span>
                    )}
                  </Property>
                ))}
            </RecordProperties>
          }
        >
          <RecordSection
            title="Related work"
            collapsible={{
              open: expandedRow === rowId,
              onOpenChange: (open) => setExpandedRow(open ? rowId : undefined),
            }}
          >
            <div className="grid min-w-0 gap-6">
              <RecordAttachments entityType="table_row" entityId={rowId} canEdit={canEdit} />
              <RecordDiscussion entityId={rowId} archived={detail.table.archived} />
              <RelatedPanel entityId={rowId} show="links" canEdit={canEdit} />
              <WorkDiscussions entityId={rowId} label="Linked messages" />
              <RecordActivity entityId={rowId} />
            </div>
          </RecordSection>
        </RecordDetailLayout>
      )}
    </>
  );
}
