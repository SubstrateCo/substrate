import { entityCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionVerbs } from "@substrate/contracts/access/levels";
import { viewFormSchema } from "@substrate/contracts/tables/forms";
import {
  type TableColumn,
  type TableView,
  type UpdateTable,
} from "@substrate/contracts/tables/input";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { ColumnForm } from "./column-form";
import { tableFilterFields, toTableFilters } from "./filters";
import { TableGrid } from "./grid/table-grid";
import { NameDialog } from "./name-dialog";
import { TableColumnsMenu } from "./table-columns-menu";
import type { DataRow, TableDetail } from "./types";
import { viewChanged, viewQuery, type ViewQuery } from "./view-query";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { useCursorPages } from "@/components/data-table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar } from "@/components/filters";
import { OptionSelect } from "@/components/forms/option-select";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageSection, PageStack, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { useTableWrites } from "@/queries/tables/mutations";
import { tablePeopleQueryOptions, tableRowsQueryOptions } from "@/queries/tables/options";
import { BetweenVerticalEnd, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";

/** The server returns at most 100 rows per page. */
const maxPageSize = 100;

/** A table holds at most this many rows. */
const tableRowLimit = 10_000;

/** The row count under a table's name. The limit shows only once the table is near it. */
function rowCountCaption(count: number) {
  if (count >= tableRowLimit * 0.8)
    return `${count.toLocaleString()} / ${tableRowLimit.toLocaleString()} rows`;
  return `${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`;
}

type PaneDialog =
  | { kind: "column"; column?: TableColumn; baseVersion: number }
  | { kind: "saveView" }
  | { kind: "renameView"; view: TableView }
  | { kind: "delete"; row: DataRow }
  | { kind: "deleteTable" }
  | { kind: "share" };

export function TablePane({
  organizationId,
  detail,
  viewId,
  onViewChange,
  onOpenRow,
  onDeleted,
  pageSize: fixedPageSize,
}: {
  organizationId: string;
  detail: TableDetail;
  viewId?: string;
  /** Keeps the selected view in the URL. Without it, as in an embedded table, the pane keeps it. */
  onViewChange?: (viewId: string | undefined) => void;
  onOpenRow: (row: DataRow) => void;
  /** Leaves the deleted table. Without it, as in an embedded table, the pane offers no delete. */
  onDeleted?: () => void;
  /**
   * Rows on a page. Without it the pane fits its rows to its own height; an embedded table grows
   * with its page and has no height to fit, so it names the size.
   */
  pageSize?: number;
}) {
  const { table, actors } = detail;
  const askAgent = useAgentAction();
  const { canEdit: editable, canManageAccess } = entityCapabilities({
    level: table.level,
    archived: false,
  });
  const pages = useCursorPages<string>();
  const [ownViewId, setOwnViewId] = useState(viewId);
  const selectedViewId = onViewChange ? viewId : ownViewId;
  const selectView = onViewChange ?? setOwnViewId;
  const view = table.views.find((view) => view.id === selectedViewId);
  const [query, setQuery] = useState(() => viewQuery(table.columns, view));
  const { filters, additional, sort, visible } = query;
  const dirty = viewChanged(table.columns, query, view);
  const mobile = !useMinWidth("md");
  const viewSelect = useRef<HTMLButtonElement>(null);
  /** The schema version the selected view was read at; saving the view expects it. */
  const viewBaseVersion = useRef(table.schemaVersion);
  const dialog = useStateDialog<PaneDialog>();
  const people = useQuery({
    ...tablePeopleQueryOptions(organizationId, table.entityId),
    enabled: dialog.value?.kind === "share",
  });
  const [pageSize, setPageSize] = useState(fixedPageSize);
  const changeQuery = (change: Partial<ViewQuery>) => {
    setQuery({ ...query, ...change });
    pages.reset();
  };
  const input = {
    tableId: table.entityId,
    filters: [...toTableFilters(table.columns, filters), ...additional],
    sort,
    columnIds: visible,
    cursor: pages.cursor,
    limit: pageSize ?? 1,
  };
  const rows = useQuery({
    ...tableRowsQueryOptions(organizationId, input),
    enabled: pageSize !== undefined,
    // A new fitted page size must not unmount the rows, or an open cell editor closes.
    placeholderData: keepPreviousData,
  });
  const fitPageSize = (fit: number) => {
    const next = Math.min(fit, maxPageSize);
    if (next === pageSize) return;
    setPageSize(next);
    pages.reset();
  };
  const writes = useTableWrites(organizationId, table.entityId, () => pages.reset());
  const { mutation } = writes;
  const updateSchema = async (
    expectedSchemaVersion: number,
    change: Pick<UpdateTable, "columns" | "primaryColumnId" | "views">,
  ) => {
    const result = await writes.updateSchema(expectedSchemaVersion, change);
    if (viewBaseVersion.current === expectedSchemaVersion && "schemaVersion" in result)
      viewBaseVersion.current = result.schemaVersion;
  };
  const chooseView = (id: string) => {
    setQuery(
      viewQuery(
        table.columns,
        table.views.find((view) => view.id === id),
      ),
    );
    selectView(id || undefined);
    viewBaseVersion.current = table.schemaVersion;
    pages.reset();
  };
  const byId = new Map(table.columns.map((column) => [column.id, column]));
  const selectedColumns = visible.flatMap((id) => byId.get(id) ?? []);
  const dialogActive = !!dialog.value;
  const editingColumn = dialog.value?.kind === "column" ? dialog.value : undefined;
  const deleting = dialog.value?.kind === "delete" ? dialog.value.row : undefined;
  const renaming = dialog.value?.kind === "renameView" ? dialog.value.view : undefined;
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((mutation) => mutation.action === "update");
  const showWriteError = mutation.error && !dialogActive && !cellWrite;
  const canDelete = canManageAccess && !!onDeleted;
  const renamable = editable ? view : undefined;
  const openDialog = (next: PaneDialog) => {
    if (next.kind === "column" || next.kind === "saveView" || next.kind === "renameView") {
      let body = "Save a new view in";
      if (next.kind === "column") {
        body = next.column
          ? `Update column ${JSON.stringify(next.column.name)} (ID: ${next.column.id}) in`
          : "Add a column to";
      } else if (next.kind === "renameView") {
        body = `Rename saved view ${JSON.stringify(next.view.name)} (ID: ${next.view.id}) in`;
      } else if (view) {
        body = `Update saved view ${JSON.stringify(view.name)} (ID: ${view.id}) in`;
      }
      askAgent(
        recordPrompt("table", table.entityId, table.name, (token) =>
          next.kind === "saveView"
            ? `${body} ${token} using these exact filters, sort and visible column IDs: ${JSON.stringify({ filters: input.filters, sort, visibleColumnIds: visible })}. View name: ${view ? JSON.stringify(view.name) : ""}`
            : `${body} ${token}. ${next.kind === "renameView" ? "New view name" : "Column name and changes"}: `,
        ),
        () => {
          mutation.reset();
          dialog.open(next);
        },
      );
      return;
    }
    mutation.reset();
    dialog.open(next);
  };
  const dialogProps = { pending: mutation.isPending, error: mutation.error, onClose: dialog.close };
  const addRow = () => writes.addRow(table.schemaVersion);
  const shareLabel = canManageAccess ? "Share" : "View access";
  const ShareIcon = canManageAccess ? UserPlus : Users;
  const openShare = () => openDialog({ kind: "share" });
  const addColumn = () => openDialog({ kind: "column", baseVersion: table.schemaVersion });
  const addRowDisabled = mutation.isPending || table.rowCount >= tableRowLimit;
  return (
    <PageStack label={table.name}>
      <PageHeader
        mobileSearch
        title={table.name}
        description={rowCountCaption(table.rowCount)}
        actions={
          <>
            {(canDelete || renamable) && (
              <DropdownMenu>
                <MoreActionsTrigger />
                <DropdownMenuContent align="end">
                  {renamable && (
                    <DropdownMenuItem
                      onSelect={() => openDialog({ kind: "renameView", view: renamable })}
                    >
                      <Pencil aria-hidden="true" />
                      Rename view
                    </DropdownMenuItem>
                  )}
                  {renamable && canDelete && <DropdownMenuSeparator />}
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
            )}
            {/* Phones keep the header to one row, as the project header does: icon buttons. */}
            {mobile ? (
              <>
                <IconAction label={shareLabel} onClick={openShare}>
                  <ShareIcon aria-hidden="true" />
                </IconAction>
                {editable && (
                  <IconAction label="Add column" onClick={addColumn}>
                    <BetweenVerticalEnd aria-hidden="true" />
                  </IconAction>
                )}
                {editable && (
                  <IconAction label="New row" disabled={addRowDisabled} onClick={addRow}>
                    <Plus aria-hidden="true" />
                  </IconAction>
                )}
              </>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={openShare}>
                  <ShareIcon aria-hidden="true" />
                  {shareLabel}
                </Button>
                {editable && (
                  <Button variant="outline" size="sm" onClick={addColumn}>
                    Add column
                  </Button>
                )}
                {editable && (
                  <Button size="sm" disabled={addRowDisabled} onClick={addRow}>
                    <Plus aria-hidden="true" />
                    New row
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      <PageSection>
        <PageToolbar
          filters={
            <>
              <OptionSelect
                trigger={{ ref: viewSelect, "aria-label": "Saved view" }}
                value={view?.id ?? ""}
                onChange={chooseView}
                options={[
                  { value: "", label: "All rows" },
                  ...table.views.map((view) => ({ value: view.id, label: view.name })),
                ]}
              />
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
              {dirty && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    chooseView(view?.id ?? "");
                    // The button leaves with the changes it discarded; keep focus in the toolbar.
                    viewSelect.current?.focus();
                  }}
                >
                  Reload view
                </Button>
              )}
              {dirty && editable && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openDialog({ kind: "saveView" })}
                >
                  {view ? "Save view changes" : "Save view"}
                </Button>
              )}
              <TableColumnsMenu
                columns={table.columns}
                primaryColumnId={table.primaryColumnId}
                visible={visible}
                editable={editable}
                pending={mutation.isPending}
                onPrimaryColumnChange={(primaryColumnId) => {
                  mutation.reset();
                  void updateSchema(table.schemaVersion, { primaryColumnId }).catch(() => {});
                }}
                onVisibleChange={(visible) => changeQuery({ visible })}
                onEditColumn={(column) =>
                  openDialog({ kind: "column", column, baseVersion: table.schemaVersion })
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
        {showWriteError && (
          <ErrorState
            variant="inline"
            title="Change was not confirmed"
            description={actionErrorMessage(mutation.error, "The table change could not be saved.")}
          />
        )}
        <TableGrid
          columns={selectedColumns}
          primaryColumnId={table.primaryColumnId}
          rows={rows.data?.rows ?? []}
          actors={actors}
          schemaVersion={table.schemaVersion}
          editable={editable}
          onSave={writes.saveCell}
          onOpen={onOpenRow}
          onDelete={(row) => openDialog({ kind: "delete", row })}
          loading={rows.isPending}
          fetching={rows.isFetching}
          error={rows.error}
          onRetry={() => {
            pages.reset();
            void rows.refetch();
          }}
          pagination={{
            mode: "server",
            pageIndex: pages.pageIndex,
            pageSize: pageSize ?? 1,
            hasNextPage: !!rows.data?.nextCursor,
            onFitPageSize: fixedPageSize === undefined ? fitPageSize : undefined,
            onPageChange: (next) =>
              next < pages.pageIndex
                ? pages.previous()
                : rows.data?.nextCursor && pages.next(rows.data.nextCursor),
            sorting: {
              value: sort ? [{ id: sort.fieldId, desc: sort.direction === "desc" }] : [],
              onChange: (value) => {
                const first = value.at(0);
                changeQuery({
                  sort: first
                    ? { fieldId: first.id, direction: first.desc ? "desc" : "asc" }
                    : null,
                });
              },
            },
          }}
        />
      </PageSection>
      {editingColumn && (
        <ColumnForm
          column={editingColumn.column}
          {...dialogProps}
          onSave={async (column) => {
            const exists = table.columns.some((existing) => existing.id === column.id);
            await updateSchema(editingColumn.baseVersion, {
              columns: exists
                ? table.columns.map((existing) => (existing.id === column.id ? column : existing))
                : [...table.columns, column],
            });
            if (!exists)
              setQuery((current) => ({ ...current, visible: [...current.visible, column.id] }));
          }}
        />
      )}
      {dialog.value?.kind === "share" && (
        <ShareAccessSheet
          name={table.name}
          canManage={canManageAccess}
          idPrefix="share"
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
      {(dialog.value?.kind === "saveView" || renaming) && (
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
              if (renaming) {
                await updateSchema(table.schemaVersion, {
                  views: table.views.map((existing) =>
                    existing.id === renaming.id ? { ...renaming, name } : existing,
                  ),
                });
              } else {
                const saved: TableView = {
                  id: view?.id ?? crypto.randomUUID(),
                  name,
                  filters: input.filters,
                  sort,
                  visibleColumnIds: visible,
                };
                const baseVersion = viewBaseVersion.current;
                await writes.updateSchema(baseVersion, {
                  views: [...table.views.filter((existing) => existing.id !== saved.id), saved],
                });
                selectView(saved.id);
                viewBaseVersion.current = baseVersion + 1;
              }
              dialog.close();
            } catch {}
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          destructive
          title="Delete row?"
          description={`Delete row ${deleting.entityId}? A stale row version will stop this action.`}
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
    </PageStack>
  );
}
