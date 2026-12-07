import { permissionVerbs } from "@substrate/contracts/access/levels";
import { viewFormSchema } from "@substrate/contracts/tables/forms";
import {
  canTitleRows,
  type TableColumn,
  type TablesWrite,
  type TableView,
} from "@substrate/contracts/tables/input";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { ColumnForm } from "./column-form";
import { tableFilterFields, toTableFilters } from "./filters";
import { TableGrid, type SaveCell } from "./grid/table-grid";
import { NameDialog } from "./name-dialog";
import { rowCountCaption, tableRowLimit } from "./row-count";
import type { DataRow, TableDetail } from "./types";
import { viewChanged, viewQuery, type ViewQuery } from "./view-query";
import { mutateTables } from "@/api/tables/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar } from "@/components/filters";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageHeader } from "@/components/layout/page-header";
import { PageToolbar, PageToolbarActions } from "@/components/layout/page-layout";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { useCursorPages } from "@/components/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMediaQuery } from "@/hooks/use-media-query";
import { invalidateRowWrite, type RowsWritten } from "@/queries/tables/invalidation";
import { tablePeopleQueryOptions, tableRowsQueryOptions } from "@/queries/tables/options";
import { invalidateTableViews } from "@/queries/targets";
import { BetweenVerticalEnd, Columns3, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";

/** The server returns at most 100 rows per page. */
const maxPageSize = 100;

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
  const editable = table.level === "edit" || table.level === "owner";
  const client = useQueryClient();
  const pages = useCursorPages<string>();
  const [ownViewId, setOwnViewId] = useState(viewId);
  const selectedViewId = onViewChange ? viewId : ownViewId;
  const selectView = onViewChange ?? setOwnViewId;
  const view = table.views.find((view) => view.id === selectedViewId);
  const [query, setQuery] = useState(() => viewQuery(table.columns, view));
  const { filters, additional, sort, visible } = query;
  const dirty = viewChanged(table.columns, query, view);
  const mobile = useMediaQuery("(max-width: 767px)");
  const viewSelect = useRef<HTMLSelectElement>(null);
  /** The schema version the selected view was read at; saving the view expects it. */
  const viewBaseVersion = useRef(table.schemaVersion);
  const dialog = useStateDialog<PaneDialog>();
  // The detail reads people only for a table with an actor column; sharing needs them for any table.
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
  const mutation = useMutation({
    mutationFn: (data: TablesWrite) => mutateTables({ data }),
    onSuccess: () => pages.reset(),
    onSettled: async (data, error, input) => {
      // A deleted table has nothing left to read; `onDeleted` clears what was cached.
      if (!error && input.action === "deleteTable") return;
      // A row write that succeeded changed only rows; anything else, or a failure, reads the
      // table again. New rows have no names or history cached yet.
      if (!error && input.action === "mutateRows")
        return invalidateRowWrite(client, organizationId, table.entityId, {
          rowIds: input.mutations.flatMap((mutation) =>
            mutation.action === "create" ? [] : [mutation.rowId],
          ),
          countChanged: input.mutations.some((mutation) => mutation.action !== "update"),
          // SAFETY: a `mutateRows` write resolves to the rows it wrote.
          written: (data as RowsWritten | undefined)?.rows,
        });
      await invalidateTableViews(
        client,
        organizationId,
        table.entityId,
        input.action === "mutateRows"
          ? input.mutations.flatMap((mutation) =>
              mutation.action === "create" ? [] : [mutation.rowId],
            )
          : [],
      );
    },
  });
  const write = (data: TablesWrite) => mutation.mutateAsync(data);
  const saveCell: SaveCell = async ({
    rowId,
    expectedVersion,
    expectedSchemaVersion,
    columnId,
    value,
  }) => {
    await write({
      action: "mutateRows",
      organizationId,
      tableId: table.entityId,
      requestId: crypto.randomUUID(),
      expectedSchemaVersion,
      mutations: [
        {
          action: "update",
          rowId,
          expectedVersion,
          ...(value === undefined ? { clear: [columnId] } : { set: { [columnId]: value } }),
        },
      ],
    });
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
  const selectedColumns = visible.flatMap((id) =>
    table.columns.filter((column) => column.id === id),
  );
  const dialogActive = !!dialog.value;
  const editingColumn = dialog.value?.kind === "column" ? dialog.value : undefined;
  const deleting = dialog.value?.kind === "delete" ? dialog.value.row : undefined;
  const renaming = dialog.value?.kind === "renameView" ? dialog.value.view : undefined;
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((mutation) => mutation.action === "update");
  const showWriteError = mutation.error && !dialogActive && !cellWrite;
  const canDelete = table.level === "owner" && !!onDeleted;
  // Save view shows only with unsaved changes, so renaming an unchanged view moves to the menu.
  const renamable = editable ? view : undefined;
  const shareLabel = table.level === "owner" ? "Share" : "View access";
  const ShareIcon = table.level === "owner" ? UserPlus : Users;
  const openShare = () => {
    mutation.reset();
    dialog.open({ kind: "share" });
  };
  const addColumn = () => {
    mutation.reset();
    dialog.open({ kind: "column", baseVersion: table.schemaVersion });
  };
  const addRow = () =>
    mutation.mutate({
      action: "mutateRows",
      organizationId,
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      requestId: crypto.randomUUID(),
      mutations: [{ action: "create", values: {} }],
    });
  const addRowDisabled = mutation.isPending || table.rowCount >= tableRowLimit;
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4" aria-label={table.name}>
      <PageHeader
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
                      onSelect={() => {
                        mutation.reset();
                        dialog.open({ kind: "renameView", view: renamable });
                      }}
                    >
                      <Pencil aria-hidden="true" />
                      Rename view
                    </DropdownMenuItem>
                  )}
                  {renamable && canDelete && <DropdownMenuSeparator />}
                  {canDelete && (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        mutation.reset();
                        dialog.open({ kind: "deleteTable" });
                      }}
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
              <IconAction label={shareLabel} onClick={openShare}>
                <ShareIcon aria-hidden="true" />
              </IconAction>
            ) : (
              <Button variant="outline" size="sm" onClick={openShare}>
                <ShareIcon aria-hidden="true" />
                {shareLabel}
              </Button>
            )}
            {editable &&
              (mobile ? (
                <IconAction label="Add column" onClick={addColumn}>
                  <BetweenVerticalEnd aria-hidden="true" />
                </IconAction>
              ) : (
                <Button variant="outline" size="sm" onClick={addColumn}>
                  Add column
                </Button>
              ))}
            {editable &&
              (mobile ? (
                <IconAction label="New row" disabled={addRowDisabled} onClick={addRow}>
                  <Plus aria-hidden="true" />
                </IconAction>
              ) : (
                <Button size="sm" disabled={addRowDisabled} onClick={addRow}>
                  <Plus aria-hidden="true" />
                  New row
                </Button>
              ))}
          </>
        }
      />
      <PageToolbar>
        <NativeSelect
          ref={viewSelect}
          aria-label="Saved view"
          value={view?.id ?? ""}
          onChange={(event) => chooseView(event.target.value)}
        >
          <NativeSelectOption value="">All rows</NativeSelectOption>
          {table.views.map((view) => (
            <NativeSelectOption key={view.id} value={view.id}>
              {view.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FilterBar
          fields={tableFilterFields(table.columns, actors).filter(
            (field) => !additional.some((filter) => filter.fieldId === field.id),
          )}
          value={filters}
          onValueChange={(value) => changeQuery({ filters: value })}
        />
        <PageToolbarActions>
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
              onClick={() => {
                mutation.reset();
                dialog.open({ kind: "saveView" });
              }}
            >
              {view ? "Save view changes" : "Save view"}
            </Button>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm">
                <Columns3 aria-hidden="true" />
                Columns
              </Button>
            </PopoverTrigger>
            <PopoverContent>
              <div className="grid max-h-80 gap-3 overflow-y-auto">
                {editable && (
                  <div className="grid gap-2">
                    <Label htmlFor="primary-column">Row title</Label>
                    <NativeSelect
                      id="primary-column"
                      value={table.primaryColumnId ?? ""}
                      disabled={mutation.isPending}
                      onChange={(event) => {
                        mutation.reset();
                        const baseVersion = table.schemaVersion;
                        void write({
                          action: "updateTable",
                          organizationId,
                          tableId: table.entityId,
                          requestId: crypto.randomUUID(),
                          expectedSchemaVersion: baseVersion,
                          primaryColumnId: event.target.value || null,
                        })
                          .then((result) => {
                            if (
                              viewBaseVersion.current === baseVersion &&
                              "schemaVersion" in result
                            )
                              viewBaseVersion.current = result.schemaVersion;
                          })
                          .catch(() => {});
                      }}
                    >
                      <NativeSelectOption value="">No title</NativeSelectOption>
                      {table.columns.filter(canTitleRows).map((column) => (
                        <NativeSelectOption key={column.id} value={column.id}>
                          {column.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-sm text-muted-foreground">
                      Rows are named by this column in links, search and row details.
                    </p>
                  </div>
                )}
                {table.columns.length === 0 && (
                  <p className="text-sm text-muted-foreground">No columns yet.</p>
                )}
                {table.columns.map((column) => (
                  <div key={column.id} className="flex items-center justify-between gap-2">
                    <Label className="min-w-0">
                      <Checkbox
                        checked={visible.includes(column.id)}
                        onCheckedChange={(checked) =>
                          changeQuery({
                            visible: checked
                              ? [...visible, column.id]
                              : visible.filter((id) => id !== column.id),
                          })
                        }
                      />
                      <span className="truncate">{column.name}</span>
                    </Label>
                    {editable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          mutation.reset();
                          dialog.open({ kind: "column", column, baseVersion: table.schemaVersion });
                        }}
                      >
                        Edit
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </PageToolbarActions>
      </PageToolbar>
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
        onSave={saveCell}
        onOpen={onOpenRow}
        onDelete={(row) => {
          mutation.reset();
          dialog.open({ kind: "delete", row });
        }}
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
                sort: first ? { fieldId: first.id, direction: first.desc ? "desc" : "asc" } : null,
              });
            },
          },
        }}
      />
      {editingColumn && (
        <ColumnForm
          column={editingColumn.column}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={dialog.close}
          onSave={async (column) => {
            const { baseVersion } = editingColumn;
            const exists = table.columns.some((existing) => existing.id === column.id);
            const result = await write({
              action: "updateTable",
              organizationId,
              tableId: table.entityId,
              requestId: crypto.randomUUID(),
              expectedSchemaVersion: baseVersion,
              columns: exists
                ? table.columns.map((existing) => (existing.id === column.id ? column : existing))
                : [...table.columns, column],
            });
            if (viewBaseVersion.current === baseVersion && "schemaVersion" in result)
              viewBaseVersion.current = result.schemaVersion;
            if (!exists)
              setQuery((current) => ({ ...current, visible: [...current.visible, column.id] }));
          }}
        />
      )}
      {dialog.value?.kind === "share" && (
        <ShareAccessSheet
          name={table.name}
          canManage={table.level === "owner"}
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
            await write({
              action: "shareTable",
              organizationId,
              tableId: table.entityId,
              requestId: crypto.randomUUID(),
              actorEntityId,
              level,
            });
          }}
        />
      )}
      {dialog.value?.kind === "saveView" && (
        <NameDialog
          title="Save view"
          description="Save these filters, sort and visible columns for everyone who can open this table. A view does not change access."
          saveLabel="Save view"
          field={{ id: "view-name", label: "View name", maxLength: 100 }}
          schema={viewFormSchema}
          name={view?.name ?? ""}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={dialog.close}
          onSave={async (name) => {
            const saved: TableView = {
              id: view?.id ?? crypto.randomUUID(),
              name,
              filters: input.filters,
              sort,
              visibleColumnIds: visible,
            };
            const baseVersion = viewBaseVersion.current;
            try {
              await write({
                action: "updateTable",
                organizationId,
                tableId: table.entityId,
                requestId: crypto.randomUUID(),
                expectedSchemaVersion: baseVersion,
                views: [...table.views.filter((existing) => existing.id !== saved.id), saved],
              });
              selectView(saved.id);
              viewBaseVersion.current = baseVersion + 1;
              dialog.close();
            } catch {
              /* Keep the view draft and show the mutation error. */
            }
          }}
        />
      )}
      {renaming && (
        <NameDialog
          title="Rename view"
          description="The new name shows for everyone who can open this table. Its filters, sort and columns stay as saved."
          saveLabel="Save"
          field={{ id: "view-name", label: "View name", maxLength: 100 }}
          schema={viewFormSchema}
          name={renaming.name}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={dialog.close}
          onSave={async (name) => {
            const renamed = { ...renaming, name };
            // The view comes from the table as read now, so it expects this schema version.
            const baseVersion = table.schemaVersion;
            try {
              const result = await write({
                action: "updateTable",
                organizationId,
                tableId: table.entityId,
                requestId: crypto.randomUUID(),
                expectedSchemaVersion: baseVersion,
                views: table.views.map((existing) =>
                  existing.id === renamed.id ? renamed : existing,
                ),
              });
              if (viewBaseVersion.current === baseVersion && "schemaVersion" in result)
                viewBaseVersion.current = result.schemaVersion;
              dialog.close();
            } catch {
              /* Keep the name draft and show the mutation error. */
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          destructive
          title="Delete row?"
          description={`Delete row ${deleting.entityId}? A stale row version will stop this action.`}
          confirmLabel="Delete row"
          pending={mutation.isPending}
          error={mutation.error}
          onClose={dialog.close}
          onConfirm={() => {
            void write({
              action: "mutateRows",
              organizationId,
              tableId: table.entityId,
              requestId: crypto.randomUUID(),
              expectedSchemaVersion: table.schemaVersion,
              mutations: [
                { action: "delete", rowId: deleting.entityId, expectedVersion: deleting.version },
              ],
            })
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
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn't delete this table. Try again."
          onClose={dialog.close}
          onConfirm={() => {
            void write({ action: "deleteTable", organizationId, tableId: table.entityId })
              .then(() => {
                dialog.close();
                onDeleted();
              })
              .catch(() => {});
          }}
        />
      )}
    </section>
  );
}
