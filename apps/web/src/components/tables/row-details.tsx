import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { cellText } from "./cell-value";
import type { TableDetail } from "./types";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { PageSheet, PageSheetHeader, PageSheetBody } from "@/components/layout/page-sheet";
import { Property, PropertyList } from "@/components/layout/record-section";
import { Heading } from "@/components/ui/heading";
import { tableLink } from "@/lib/navigation/record-links";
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
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  return (
    <PageSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label="Table row"
    >
      <PageSheetHeader title={detail.table.name} />
      <PageSheetBody>
        <div className="space-y-6">
          {row.isPending && <LoadingState label="Loading row" />}
          {row.error && (
            <ErrorState
              title="Could not open row"
              description={actionErrorMessage(row.error, "This row is unavailable.")}
            />
          )}
          {row.data && (
            <>
              <Heading level={2} variant="record">
                Row · {rowId.slice(-8)}
              </Heading>
              <PropertyList>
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
                    <span>{cellText(column, row.data.values[column.id], detail.actors)}</span>
                  </Property>
                ))}
              </PropertyList>
              <WorkDiscussions entityId={rowId} label="Linked messages" />
            </>
          )}
        </div>
      </PageSheetBody>
    </PageSheet>
  );
}
