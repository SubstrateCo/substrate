import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import type { CatalogProps } from "./types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { TablePane } from "@/components/tables/table-pane";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  contactLink,
  crmLink,
  interfaceLink,
  tableLink,
  taskLink,
  workLink,
} from "@/lib/navigation/record-links";
import { tableQueryOptions } from "@/queries/tables/options";

function recordTarget(
  organizationId: string,
  { entityType, entityId }: InterfaceComponentProps<"RecordLink">,
) {
  switch (entityType) {
    case "task":
      return taskLink(organizationId, entityId);
    case "project":
      return workLink(organizationId, entityId);
    case "table":
      return tableLink(organizationId, entityId);
    case "table_row":
      return tableLink(organizationId, undefined, entityId);
    case "interface":
      return interfaceLink(organizationId, entityId);
    case "account":
      return crmLink(organizationId, "accounts", entityId);
    case "deal":
      return crmLink(organizationId, "deals", entityId);
    case "contact":
      return contactLink(organizationId, entityId);
  }
}

export function RecordLinkView({ element }: CatalogProps<"RecordLink">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Link
      {...recordTarget(organizationId, element.props)}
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
