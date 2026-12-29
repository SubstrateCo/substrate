import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionVerbs } from "@substrate/contracts/access/levels";
import { viewFormSchema } from "@substrate/contracts/tables/forms";
import type { TableColumn, TableView } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { ColumnControls } from "./column-controls";
import { ColumnForm } from "./column-form";
import { tableFilterFields } from "./filters";
import { TableGrid } from "./grid/table-grid";
import { NamedBehaviorMenu } from "./named-behavior-menu";
import { TableDetailsForm } from "./table-details-form";
import type { DataRow, TableDetail } from "./types";
import { useTableView } from "./use-table-view";
import { columnLayout } from "./view-query";
import type { listTables } from "@/api/tables/requests";
import type { AppColumnMeta } from "@/components/data-table/table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ResponsiveAction } from "@/components/feedback/actions/responsive-action";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar, ViewOptionControl } from "@/components/filters";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageSection, PageView, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { usePhone } from "@/hooks/media/use-media-query";
import { useArchiveRecord } from "@/queries/records/archive";
import { tablePeopleQueryOptions } from "@/queries/tables/options";
import {
  Archive,
  BetweenVerticalEnd,
  ListFilter,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";

type PaneDialog =
  | { kind: "column"; column?: TableColumn; baseVersion: number }
  | { kind: "saveView" }
  | { kind: "renameView"; view: TableView }
  | { kind: "delete"; row: DataRow }
  | { kind: "deleteTable" }
  | { kind: "archive" }
  | { kind: "details" }
  | { kind: "share" };

export function TablePane({
  back,
  organizationId,
  detail,
  viewId,
  onViewChange,
  onOpenRow,
  onDeleted,
  pageSize,
  tables = [],
}: {
  back?: ReactNode;
  organizationId: string;
  detail: TableDetail;
  viewId?: string;
  onViewChange?: (viewId: string | undefined) => void;
  onOpenRow: (row: DataRow) => void;
  onDeleted?: () => void;
  pageSize?: number;
  tables?: Awaited<ReturnType<typeof listTables>>;
}) {
  const { table, actors } = detail;
  const {
    canEdit: editable,
    canManageAccess,
    canArchive,
    canDelete: deletable,
  } = recordCapabilities("table", {
    level: table.level,
    archived: table.archived,
  });
  const {
    view,
    dirty,
    chooseView,
    selectedRuleId,
    chooseRule,
    query: { filters, additional, visible },
    changeQuery,
    rows,
    pagination,
    retry,
    writes,
  } = useTableView({ organizationId, table, viewId, onViewChange, pageSize });
  const columns = columnLayout(table.columns, visible);
  const dialog = useStateDialog<PaneDialog>();
  const people = useQuery({
    ...tablePeopleQueryOptions(organizationId, table.entityId),
    enabled: dialog.value?.kind === "share",
  });
  const [widths, setWidths] = useState<Record<string, AppColumnMeta["width"]>>({});
  const archiveMutation = useArchiveRecord(organizationId, "tables");
  const { mutation, updateSchema } = writes;
  const editingColumn = dialog.value?.kind === "column" ? dialog.value : undefined;
  const deleting = dialog.value?.kind === "delete" ? dialog.value.row : undefined;
  const renaming = dialog.value?.kind === "renameView" ? dialog.value.view : undefined;
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((m) => m.action === "update" || m.action === "apply");
  const canDelete = deletable && Boolean(onDeleted);
  const renamable = canManageAccess ? view : undefined;
  const openDialog = (next: PaneDialog) => {
    if (
      (next.kind === "column" || next.kind === "saveView" || next.kind === "renameView") &&
      !canManageAccess
    )
      return;
    mutation.reset();
    archiveMutation.reset();
    dialog.open(next);
  };
  const dialogProps = { pending: mutation.isPending, error: mutation.error, onClose: dialog.close };
  const ShareIcon = canManageAccess ? UserPlus : Users;
  const phone = usePhone();
  const shareLabel = canManageAccess ? "Share" : "View access";
  const share = () => openDialog({ kind: "share" });
  const addColumn = () => openDialog({ kind: "column", baseVersion: table.schemaVersion });
  return (
    <PageView
      scroll="content"
      header={
        <PageHeader
          leading={back}
          title={
            <>
              <span title={table.description || undefined}>{table.name}</span>
              {table.archived && <Tag icon={<Archive aria-hidden="true" />}>Archived</Tag>}
            </>
          }
          actions={
            <>
              <DropdownMenu>
                <MoreActionsTrigger />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => openDialog({ kind: "details" })}>
                    <Pencil aria-hidden="true" />
                    Table details
                  </DropdownMenuItem>
                  {phone && (
                    <>
                      <DropdownMenuItem onSelect={share}>
                        <ShareIcon aria-hidden="true" />
                        {shareLabel}
                      </DropdownMenuItem>
                      {canManageAccess && (
                        <DropdownMenuItem onSelect={addColumn}>
                          <BetweenVerticalEnd aria-hidden="true" />
                          Add column
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                  {renamable && (
                    <DropdownMenuItem
                      onSelect={() => openDialog({ kind: "renameView", view: renamable })}
                    >
                      <Pencil aria-hidden="true" />
                      Rename view
                    </DropdownMenuItem>
                  )}
                  {canArchive && (
                    <DropdownMenuItem onSelect={() => openDialog({ kind: "archive" })}>
                      {table.archived ? (
                        <RotateCcw aria-hidden="true" />
                      ) : (
                        <Archive aria-hidden="true" />
                      )}
                      {table.archived ? "Restore table" : "Archive table"}
                    </DropdownMenuItem>
                  )}
                  {(renamable || canArchive) && canDelete && <DropdownMenuSeparator />}
                  {canDelete && (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => openDialog({ kind: "deleteTable" })}
                    >
                      <Trash2 aria-hidden="true" />
                      Delete table
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {!phone && (
                <ResponsiveAction
                  label={shareLabel}
                  icon={<ShareIcon aria-hidden="true" />}
                  onClick={share}
                />
              )}
              {!phone && canManageAccess && (
                <ResponsiveAction
                  label="Add column"
                  icon={<BetweenVerticalEnd aria-hidden="true" />}
                  onClick={addColumn}
                />
              )}
              {editable && (
                <ResponsiveAction
                  label="New row"
                  variant="default"
                  icon={<Plus aria-hidden="true" />}
                  disabled={mutation.isPending}
                  onClick={() => writes.addRow(table.schemaVersion)}
                />
              )}
            </>
          }
        />
      }
    >
      <PageSection>
        <PageToolbar
          filters={
            <>
              {table.views.length > 0 && (
                <ViewOptionControl
                  label="View"
                  icon={ListFilter}
                  value={view?.id ?? ""}
                  onValueChange={chooseView}
                  options={[
                    { value: "", label: "Default" },
                    ...table.views.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
              )}
              {table.rules.length > 0 && (
                <ViewOptionControl
                  label="Rule"
                  icon={ListFilter}
                  value={selectedRuleId}
                  onValueChange={chooseRule}
                  options={[
                    { value: "", label: "No rule" },
                    ...table.rules.map((rule) => ({ value: rule.id, label: rule.name })),
                  ]}
                />
              )}
              <FilterBar
                fields={tableFilterFields(table.columns, actors).filter(
                  (field) => !additional.some((filter) => filter.fieldId === field.id),
                )}
                value={filters}
                onValueChange={(value) => changeQuery({ filters: value })}
              />
            </>
          }
          actions={
            <>
              {canManageAccess && (
                <NamedBehaviorMenu organizationId={organizationId} detail={detail} />
              )}
              {dirty && (
                <Button variant="ghost" size="sm" onClick={() => chooseView(view?.id ?? "")}>
                  Reset view
                </Button>
              )}
              {dirty && canManageAccess && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openDialog({ kind: "saveView" })}
                >
                  {view ? "Save view changes" : "Save view"}
                </Button>
              )}
              <ColumnControls
                layout={columns}
                onVisibleChange={(visible) => changeQuery({ visible })}
                widths={widths}
                onWidthsChange={setWidths}
                management={
                  canManageAccess
                    ? {
                        table,
                        pending: mutation.isPending,
                        onPrimaryChange: (primaryColumnId) => {
                          mutation.reset();
                          void updateSchema(table.schemaVersion, { primaryColumnId }).catch(
                            () => {},
                          );
                        },
                        onEdit: (column) =>
                          openDialog({ kind: "column", column, baseVersion: table.schemaVersion }),
                      }
                    : undefined
                }
              />
            </>
          }
        />
        {additional.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">
              {additional.length} advanced saved filters remain active.
            </p>
            <Button variant="outline" size="sm" onClick={() => changeQuery({ additional: [] })}>
              Remove advanced filters
            </Button>
          </div>
        )}
        {mutation.error && !dialog.value && !cellWrite && (
          <ErrorState
            variant="inline"
            title="Change was not confirmed"
            description={actionErrorMessage(mutation.error, "The table change could not be saved.")}
          />
        )}
        <TableGrid
          tableEntityId={table.entityId}
          columns={columns.selected}
          widths={widths}
          primaryColumnId={table.primaryColumnId}
          rows={rows.data?.rows ?? []}
          actors={actors}
          schemaVersion={table.schemaVersion}
          editable={editable}
          onSave={writes.saveCell}
          actions={table.actions}
          onApply={(row, actionId) =>
            writes.applyAction(table.schemaVersion, row.entityId, row.version, actionId)
          }
          onOpen={onOpenRow}
          onDelete={(row) => openDialog({ kind: "delete", row })}
          loading={rows.isPending}
          fetching={rows.isFetching}
          error={rows.error}
          onRetry={retry}
          pagination={pagination}
        />
      </PageSection>
      {dialog.value?.kind === "details" && (
        <TableDetailsForm
          table={table}
          canEdit={canManageAccess}
          {...dialogProps}
          onSave={updateSchema}
        />
      )}
      {editingColumn && canManageAccess && (
        <ColumnForm
          column={editingColumn.column}
          columns={table.columns}
          tables={tables}
          {...dialogProps}
          onSave={(column) => writes.saveColumn(editingColumn.baseVersion, column)}
        />
      )}
      {dialog.value?.kind === "share" && (
        <ShareAccessSheet
          name={table.name}
          canManage={canManageAccess}
          recordType="table"
          description="Share the whole table, not individual rows or views. Assignment alone never grants access."
          effect={(person, level) =>
            `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose direct access to"} ${table.name} and all its rows. Agents use their owner's access.`
          }
          people={(people.data ?? []).filter((actor) => actor.type === "human")}
          loading={people.isPending}
          loadError={people.error}
          onRetry={() => void people.refetch()}
          members={table.members}
          pending={mutation.isPending}
          onClose={dialog.close}
          onSave={async (actorEntityId, level) => {
            await writes.shareTable(actorEntityId, level);
          }}
        />
      )}
      {canManageAccess && (dialog.value?.kind === "saveView" || renaming) && (
        <NameDialog
          key={dialog.value?.kind}
          title={renaming ? "Rename view" : "Save view"}
          description={
            renaming
              ? "The new name shows for everyone who can open this table. Its filters, sort and columns stay as saved."
              : "Save these filters, sort and visible columns for everyone who can open this table. A view does not change access."
          }
          saveLabel={renaming ? "Save" : "Save view"}
          field={{ id: "view-name", label: "View name", maxLength: 100 }}
          schema={viewFormSchema}
          name={renaming?.name ?? view?.name ?? ""}
          {...dialogProps}
          onSave={async (name) => {
            try {
              await writes.saveView(name, renaming);
              dialog.close();
            } catch {}
          }}
        />
      )}
      {deleting && editable && (
        <ConfirmDialog
          destructive
          title="Delete row?"
          description={`Delete “${deleting.title}” from ${table.name}? This can’t be undone.`}
          confirmLabel="Delete row"
          {...dialogProps}
          onConfirm={() => {
            void writes
              .deleteRow(table.schemaVersion, deleting.entityId, deleting.version)
              .then(dialog.close)
              .catch(() => {});
          }}
        />
      )}
      {dialog.value?.kind === "deleteTable" && onDeleted && (
        <ConfirmDialog
          destructive
          title={`Delete "${table.name}"?`}
          description="The table and all its rows are deleted for good. This cannot be undone."
          confirmLabel="Delete table"
          {...dialogProps}
          errorDescription="Couldn't delete this table. Try again."
          onConfirm={() => {
            void writes
              .deleteTable()
              .then(() => {
                dialog.close();
                onDeleted();
              })
              .catch(() => {});
          }}
        />
      )}
      {dialog.value?.kind === "archive" && canArchive && (
        <ConfirmDialog
          title={`${table.archived ? "Restore" : "Archive"} ${table.name}?`}
          description={
            table.archived
              ? "Show this table in active lists and allow changes again. Its access does not change."
              : "Hide this table from active lists and make its rows read-only. History and access stay available."
          }
          confirmLabel={table.archived ? "Restore table" : "Archive table"}
          pending={archiveMutation.isPending}
          error={archiveMutation.error}
          onClose={dialog.close}
          onConfirm={() =>
            archiveMutation.mutate(
              { entityId: table.entityId, archived: !table.archived },
              { onSuccess: dialog.close },
            )
          }
        />
      )}
    </PageView>
  );
}
