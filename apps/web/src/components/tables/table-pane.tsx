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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePhone } from "@/hooks/media/use-media-query";
import { useArchiveRecord } from "@/queries/records/archive";
import { tablePeopleQueryOptions } from "@/queries/tables/options";
import {
  Archive,
  BetweenVerticalEnd,
  Eye,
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
  | { kind: "archive"; archived: boolean }
  | { kind: "details" }
  | { kind: "share" };

function dialogAllowed(
  dialog: PaneDialog,
  access: ReturnType<typeof recordCapabilities>,
  archived: boolean,
) {
  switch (dialog.kind) {
    case "column":
    case "saveView":
    case "renameView":
      return access.canEditStructure;
    case "delete":
      return access.canEdit;
    case "deleteTable":
      return access.canDelete;
    case "archive":
      return access.canArchive && dialog.archived !== archived;
    case "details":
    case "share":
      return access.canView;
  }
}

function TableHeader({
  back,
  table,
  access,
  view,
  openDialog,
  pending,
  onAddRow,
}: {
  back?: ReactNode;
  table: TableDetail["table"];
  access: ReturnType<typeof recordCapabilities>;
  view?: TableView;
  openDialog: (next: PaneDialog) => void;
  pending: boolean;
  onAddRow: () => void;
}) {
  const { canEdit: editable, canEditStructure, canShare, canArchive, canDelete } = access;
  const renamable = canEditStructure ? view : undefined;
  const ShareIcon = canShare ? UserPlus : Users;
  const phone = usePhone();
  const shareLabel = canShare ? "Share" : "View access";
  const share = () => openDialog({ kind: "share" });
  const addColumn = () => openDialog({ kind: "column", baseVersion: table.schemaVersion });
  return (
    <PageHeader
      leading={back}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate" title={table.description || undefined}>
            {table.name}
          </span>
          {table.archived && (
            <Tag className="shrink-0" icon={<Archive aria-hidden="true" className="size-3" />}>
              Archived
            </Tag>
          )}
        </span>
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
                  {canEditStructure && (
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
                <DropdownMenuItem
                  onSelect={() => openDialog({ kind: "archive", archived: !table.archived })}
                >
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
          {!phone && canEditStructure && (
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
              disabled={pending}
              onClick={onAddRow}
            />
          )}
        </>
      }
    />
  );
}

type Tables = Awaited<ReturnType<typeof listTables>>;
type Writes = ReturnType<typeof useTableView>["writes"];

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
  tables?: Tables;
}) {
  const { table, actors } = detail;
  const capabilities = recordCapabilities("table", { ...table, inherited: false });
  const access = { ...capabilities, canDelete: capabilities.canDelete && !!onDeleted };
  const { canEdit: editable, canEditStructure } = access;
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
  const [widths, setWidths] = useState<Record<string, AppColumnMeta["width"]>>({});
  const [editMode, setEditMode] = useState(false);
  const [editing, setEditing] = useState(false);
  const { mutation, updateSchema } = writes;
  const [dialog, setDialog] = useState<PaneDialog>();
  if (dialog && !dialogAllowed(dialog, access, table.archived)) setDialog(undefined);
  const openDialog = (next: PaneDialog) => {
    if (!dialogAllowed(next, access, table.archived)) return;
    mutation.reset();
    setDialog(next);
  };
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((m) => m.action === "update" || m.action === "apply");
  return (
    <PageView
      scroll="content"
      header={
        <TableHeader
          back={back}
          table={table}
          access={access}
          view={view}
          openDialog={openDialog}
          pending={mutation.isPending}
          onAddRow={() => writes.addRow(table.schemaVersion)}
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
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  <ToggleGroup
                    type="single"
                    variant="segmented"
                    aria-label="Table interaction mode"
                    value={editMode ? "edit" : "browse"}
                    onValueChange={(value) => {
                      if (value && !editing) setEditMode(value === "edit");
                    }}
                  >
                    <ToggleGroupItem value="browse" disabled={editing}>
                      <Eye aria-hidden="true" />
                      Browse
                    </ToggleGroupItem>
                    <ToggleGroupItem value="edit">
                      <Pencil aria-hidden="true" />
                      Edit
                    </ToggleGroupItem>
                  </ToggleGroup>
                  {editing && (
                    <span className="text-xs text-muted-foreground" role="status">
                      Finish the current edit before browsing.
                    </span>
                  )}
                </div>
              )}
              {canEditStructure && (
                <NamedBehaviorMenu organizationId={organizationId} detail={detail} />
              )}
              {dirty && (
                <Button variant="ghost" size="sm" onClick={() => chooseView(view?.id ?? "")}>
                  Reset view
                </Button>
              )}
              {dirty && canEditStructure && (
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
                  canEditStructure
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
        {mutation.error && !dialog && !cellWrite && (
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
          editMode={editMode}
          onEditingChange={setEditing}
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
      {dialog && (
        <TableDialog
          dialog={dialog}
          organizationId={organizationId}
          table={table}
          tables={tables}
          access={access}
          view={view}
          writes={writes}
          onDeleted={onDeleted}
          onClose={() => setDialog((current) => (current === dialog ? undefined : current))}
        />
      )}
    </PageView>
  );
}

type TableDialogProps = {
  organizationId: string;
  table: TableDetail["table"];
  onClose: () => void;
};

function TableDialog({
  dialog,
  organizationId,
  table,
  tables,
  access,
  view,
  writes,
  onDeleted,
  onClose,
}: TableDialogProps & {
  dialog: PaneDialog;
  tables: Tables;
  access: ReturnType<typeof recordCapabilities>;
  view?: TableView;
  writes: Writes;
  onDeleted?: () => void;
}) {
  const { mutation, updateSchema } = writes;
  const record = { organizationId, table, onClose };
  const dialogProps = { pending: mutation.isPending, error: mutation.error, onClose };
  switch (dialog.kind) {
    case "details":
      return (
        <TableDetailsForm
          table={table}
          canEdit={access.canEditStructure}
          {...dialogProps}
          onSave={updateSchema}
        />
      );
    case "column":
      return (
        <ColumnForm
          column={dialog.column}
          columns={table.columns}
          tables={tables}
          {...dialogProps}
          onSave={(column) => writes.saveColumn(dialog.baseVersion, column)}
        />
      );
    case "share":
      return <TableSharing {...record} canManage={access.canShare} writes={writes} />;
    case "saveView":
    case "renameView": {
      const renaming = dialog.kind === "renameView" ? dialog.view : undefined;
      return (
        <NameDialog
          key={dialog.kind}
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
              onClose();
            } catch {}
          }}
        />
      );
    }
    case "delete": {
      const deleting = dialog.row;
      return (
        <ConfirmDialog
          destructive
          title="Delete row?"
          description={`Delete “${deleting.title}” from ${table.name}? This can’t be undone.`}
          confirmLabel="Delete row"
          {...dialogProps}
          onConfirm={() => {
            void writes
              .deleteRow(table.schemaVersion, deleting.entityId, deleting.version)
              .then(onClose)
              .catch(() => {});
          }}
        />
      );
    }
    case "deleteTable":
      if (!onDeleted) return null;
      return (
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
                onClose();
                onDeleted();
              })
              .catch(() => {});
          }}
        />
      );
    case "archive":
      return <TableArchive {...record} archived={dialog.archived} />;
  }
}

function TableArchive({
  organizationId,
  table,
  archived,
  onClose,
}: TableDialogProps & { archived: boolean }) {
  const archiveMutation = useArchiveRecord(organizationId, "tables");
  return (
    <ConfirmDialog
      title={`${archived ? "Archive" : "Restore"} ${table.name}?`}
      description={
        archived
          ? "Hide this table from active lists and make its rows read-only. History and access stay available."
          : "Show this table in active lists and allow changes again. Its access does not change."
      }
      confirmLabel={archived ? "Archive table" : "Restore table"}
      pending={archiveMutation.isPending}
      error={archiveMutation.error}
      onClose={onClose}
      onConfirm={() =>
        archiveMutation.mutate({ entityId: table.entityId, archived }, { onSuccess: onClose })
      }
    />
  );
}

function TableSharing({
  organizationId,
  table,
  canManage,
  writes,
  onClose,
}: TableDialogProps & { canManage: boolean; writes: Writes }) {
  const people = useQuery(tablePeopleQueryOptions(organizationId, table.entityId));
  return (
    <ShareAccessSheet
      entityId={table.entityId}
      name={table.name}
      canManage={canManage}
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
      pending={writes.mutation.isPending}
      onClose={onClose}
      onSave={async (actorEntityId, level) => {
        await writes.shareTable(actorEntityId, level);
      }}
    />
  );
}
