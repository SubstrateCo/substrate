import {
  managedResourceActions,
  managedResourceTypes,
  resourceActionLabels,
  type ManagedResource,
  type ResourceAction,
} from "@substrate/contracts/organizations/resources";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar, type FilterField, type FilterValue } from "@/components/filters";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PageSection, PageToolbar } from "@/components/layout/page-layout";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { Input } from "@/components/ui/input";
import { resourceState } from "@/lib/resource-state";
import { managedResourcesQueryOptions, useManageResource } from "@/queries/organizations/resources";
import { Archive, ArchiveRestore, Blocks, Trash2 } from "lucide-react";
import { toast } from "sonner";

const actionIcons = { archive: Archive, restore: ArchiveRestore, delete: Trash2 };
type ResourceFilterId = "type" | "status";
const filterFields: FilterField<ResourceFilterId>[] = [
  {
    id: "type",
    label: "Type",
    kind: "option",
    icon: Blocks,
    multiple: true,
    options: managedResourceTypes.map((type) => ({ value: type, label: recordTypes[type].label })),
  },
  {
    id: "status",
    label: "Status",
    kind: "option",
    icon: Archive,
    options: [
      { value: "active", label: "Active" },
      { value: "archived", label: "Archived" },
    ],
  },
];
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

export function ManagedResources({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedResourcesQueryOptions(organizationId));
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValue<ResourceFilterId>>({});
  const manage = useManageResource(organizationId);
  const fallback = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<{ entityId: string; action: ResourceAction }>(fallback);
  const resource = resourceState(list);
  const onRetry = () => void list.refetch();
  const target = resource.data?.find((row) => row.entityId === dialog.value?.entityId);
  const rows = resource.data?.filter(
    (row) =>
      row.name.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!filters.type?.values.length || filters.type.values.includes(row.type)) &&
      (!filters.status?.values.length ||
        filters.status.values.includes(row.archived ? "archived" : "active")),
  );
  const filtered = !!search.trim() || !!filters.type || !!filters.status;
  const action = dialog.value?.action;
  let description = "The resource becomes active again. Existing access stays unchanged.";
  if (action === "delete")
    description =
      "This removes the resource and its contained records from the workspace. Linked records keep their own access. You are not added as a member.";
  else if (action === "archive")
    description =
      "The resource moves to the archive. This does not give you access to its content.";
  if (action === "archive" && target?.type === "project")
    description =
      "The project and its tasks become read-only. Members keep their access. This does not give you access to its content.";
  if (action === "archive" && target?.type === "channel")
    description =
      "History and access stay unchanged. Existing calls and agent work can finish. New activity is disabled. This does not give you access to its messages.";
  const actions = (row: ManagedResource) =>
    managedResourceActions(row).map((rowAction) => {
      const Icon = actionIcons[rowAction];
      return (
        <RowAction
          key={rowAction}
          label={`${resourceActionLabels[rowAction]} ${row.name}`}
          destructive={rowAction === "delete"}
          onClick={() => {
            manage.reset();
            dialog.open({ entityId: row.entityId, action: rowAction });
          }}
        >
          <Icon aria-hidden="true" />
        </RowAction>
      );
    });
  return (
    <PageSection>
      <p className="shrink-0 text-sm text-muted-foreground">
        Archive, restore or delete projects, CRM records, tables, interfaces and channels.
      </p>
      <PageToolbar>
        <div className="flex w-full min-w-0 sm:w-64">
          <Input
            type="search"
            aria-label="Search resources"
            placeholder="Search resources…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <FilterBar fields={filterFields} value={filters} onValueChange={setFilters} />
        {rows && (
          <span className="ml-auto text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "resource" : "resources"}
          </span>
        )}
      </PageToolbar>
      <div ref={fallback} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
        {resource.status === "unavailable" && (
          <ErrorState
            title="Resources unavailable"
            description="Organization admin access is required."
          />
        )}
        {resource.status === "error" && (
          <ErrorState title="Resources unavailable" onRetry={onRetry} />
        )}
        {resource.status === "loading" && (
          <div role="status" aria-label="Loading resources">
            <ContentNotice
              variant="compact"
              icon={Blocks}
              title="Loading resources"
              description="Projects, CRM records, tables, interfaces and channels appear here."
            />
          </div>
        )}
        {resource.data && (
          <AppTable
            key={JSON.stringify([search, filters])}
            name="Organization resources"
            columns={columns}
            data={rows ?? []}
            pagination={{ mode: "client", pageSize: 10 }}
            getRowId={(row) => row.entityId}
            empty={{
              title: filtered ? "No matching resources" : "No resources",
              description: filtered
                ? "Try another search or clear your filters."
                : "Projects, CRM records, tables, interfaces and channels appear here.",
              icon: Blocks,
              variant: "compact",
            }}
            rowActions={{
              label: (row) => `${row.name} actions`,
              width: "w-24",
              render: actions,
              alwaysVisible: true,
            }}
            renderMobileRow={(row) => (
              <>
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <span className="min-w-0 font-medium wrap-anywhere">{row.name}</span>
                  <RowActions label={`${row.name} actions`} alwaysVisible>
                    {actions(row)}
                  </RowActions>
                </div>
                <span className="text-sm text-muted-foreground">
                  {recordTypes[row.type].label} · {row.archived ? "Archived" : "Active"}
                </span>
              </>
            )}
          />
        )}
      </div>
      {target && action && (
        <ConfirmDialog
          title={`${resourceActionLabels[action]} ${target.name}?`}
          description={description}
          confirmLabel={resourceActionLabels[action]}
          destructive={action === "delete"}
          pending={manage.isPending}
          error={manage.error}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            manage.mutate(
              { resource: target, action },
              {
                onSuccess: () => {
                  toast.success("Resource updated");
                  dialog.close();
                },
              },
            )
          }
        />
      )}
    </PageSection>
  );
}
