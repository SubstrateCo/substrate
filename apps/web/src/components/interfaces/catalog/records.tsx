import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import type { CatalogProps } from "./types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { TablePane } from "@/components/tables/table-pane";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { tableQueryOptions } from "@/queries/tables/options";

export function RecordLinkView({ element }: CatalogProps<"RecordLink">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Link
      {...recordLink(organizationId, element.props)}
      className="truncate text-sm text-primary underline-offset-4 hover:underline"
    >
      {element.props.label}
    </Link>
  );
}

/** The real table, with the viewer's own access, filters and edits. */
export function TableViewView({ element }: CatalogProps<"TableView">) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const detail = useQuery(tableQueryOptions(organizationId, element.props.tableId));
  if (detail.isPending) return <LoadingState label="Loading table" />;
  if (detail.error)
    return (
      <ErrorState
        title="Could not open table"
        description={actionErrorMessage(detail.error, "You may not have access to this table.")}
        onRetry={() => void detail.refetch()}
      />
    );
  return (
    <div className="flex min-h-96 min-w-0 flex-col">
      <TablePane
        key={detail.data.table.entityId}
        organizationId={organizationId}
        detail={detail.data}
        onOpenRow={(row) => {
          void navigate(tableLink(organizationId, row.tableEntityId, row.entityId));
        }}
      />
    </div>
  );
}
