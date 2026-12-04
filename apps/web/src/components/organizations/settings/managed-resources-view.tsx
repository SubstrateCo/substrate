import {
  managedResourceActions,
  resourceActionLabels,
  type ManagedResource,
  type ResourceAction,
} from "@substrate/contracts/organizations/resources";
import { recordTypes } from "@substrate/contracts/records";

import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { Tag } from "@/components/feedback/badges/tag";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { AppTable, createAppColumnHelper } from "@/components/table";
import type { ResourceState } from "@/lib/resource-state";
import { Archive, ArchiveRestore, Blocks, Trash2 } from "lucide-react";

const actionIcons = { archive: Archive, restore: ArchiveRestore, delete: Trash2 };
const column = createAppColumnHelper<ManagedResource>();
const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    cell: ({ getValue }) => (
      <span className="block truncate font-medium" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor((row) => recordTypes[row.type].label, {
    id: "type",
    header: "Type",
    meta: { width: "w-36" },
  }),
  column.accessor("archived", {
    header: "Status",
    meta: { width: "w-28" },
    cell: ({ getValue }) => <Tag>{getValue() ? "Archived" : "Active"}</Tag>,
  }),
]);

export function ManagedResourcesView({
  resource,
  onRetry,
  onAction,
}: {
  resource: ResourceState<ManagedResource[]>;
  onRetry: () => void;
  onAction: (resource: ManagedResource, action: ResourceAction) => void;
}) {
  if (resource.status === "unavailable")
    return (
      <ErrorState
        title="Resources unavailable"
        description="Organization admin access is required."
      />
    );
  if (resource.status === "error")
    return <ErrorState title="Resources unavailable" onRetry={onRetry} />;
  if (resource.status === "loading")
    return (
      <div role="status" aria-label="Loading resources">
        <ContentNotice
          variant="compact"
          icon={Blocks}
          title="Loading resources"
          description="Projects, CRM records, tables and interfaces appear here."
        />
      </div>
    );
  const actions = (row: ManagedResource) =>
    managedResourceActions(row).map((action) => {
      const Icon = actionIcons[action];
      return (
        <RowAction
          key={action}
          label={`${resourceActionLabels[action]} ${row.name}`}
          destructive={action === "delete"}
          onClick={() => onAction(row, action)}
        >
          <Icon aria-hidden="true" />
        </RowAction>
      );
    });
  return (
    <div className="space-y-3">
      {resource.status === "stale" && (
        <StaleNotice title="This list may be out of date." onRetry={onRetry} />
      )}
      <AppTable
        name="Organization resources"
        columns={columns}
        data={resource.data ?? []}
        getRowId={(row) => row.entityId}
        empty={{
          title: "No resources",
          description: "Projects, CRM records, tables and interfaces appear here.",
          icon: Blocks,
          variant: "compact",
        }}
        rowActions={{ label: (row) => `${row.name} actions`, width: "w-24", render: actions }}
        renderMobileRow={(row) => (
          <>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <span className="min-w-0 font-medium wrap-anywhere">{row.name}</span>
              <RowActions label={`${row.name} actions`}>{actions(row)}</RowActions>
            </div>
            <span className="text-sm text-muted-foreground">
              {recordTypes[row.type].label} · {row.archived ? "Archived" : "Active"}
            </span>
          </>
        )}
      />
    </div>
  );
}
