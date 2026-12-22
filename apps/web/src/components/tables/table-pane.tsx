import { entityCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionVerbs } from "@substrate/contracts/access/levels";
import { viewFormSchema } from "@substrate/contracts/tables/forms";
import {
  canTitleRows,
  type TableColumn,
  type TableView,
  type UpdateTable,
} from "@substrate/contracts/tables/input";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useRef, useState, type ReactNode } from "react";

import { ColumnForm } from "./column-form";
import { tableFilterFields, toTableFilters } from "./filters";
import { TableGrid } from "./grid/table-grid";
import type { DataRow, TableDetail } from "./types";
import { viewChanged, viewQuery, type ViewQuery } from "./view-query";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { useCursorPages } from "@/components/data-table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ResponsiveAction } from "@/components/feedback/actions/responsive-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar } from "@/components/filters";
import { OptionSelect } from "@/components/forms/option-select";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageSection, PageView, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { useTableWrites } from "@/queries/tables/mutations";
import { tablePeopleQueryOptions, tableRowsQueryOptions } from "@/queries/tables/options";
import { BetweenVerticalEnd, Columns3, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";

const maxPageSize = 100;

type PaneDialog =
  | { kind: "column"; column?: TableColumn; baseVersion: number }
  | { kind: "saveView" }
  | { kind: "renameView"; view: TableView }
  | { kind: "delete"; row: DataRow }
  | { kind: "deleteTable" }
  | { kind: "share" };

export function TablePane({
  back,
  organizationId,
  detail,
  viewId,
  onViewChange,
  onOpenRow,
  onDeleted,
  pageSize: fixedPageSize,
}: {
  back?: ReactNode;
  organizationId: string;
  detail: TableDetail;
  viewId?: string;
  onViewChange?: (viewId: string | undefined) => void;
  onOpenRow: (row: DataRow) => void;
  onDeleted?: () => void;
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
  const view = table.views.find((item) => item.id === selectedViewId);
  const [query, setQuery] = useState(() => viewQuery(table.columns, view));
  const { filters, additional, sort, visible } = query;
  const dirty = viewChanged(table.columns, query, view);
  const viewSelect = useRef<HTMLButtonElement>(null);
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
    placeholderData: keepPreviousData,
  });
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
        table.views.find((item) => item.id === id),
      ),
    );
    selectView(id || undefined);
    viewBaseVersion.current = table.schemaVersion;
    pages.reset();
  };
  const byId = new Map(table.columns.map((column) => [column.id, column]));
  const selectedColumns = visible.flatMap((id) => byId.get(id) ?? []);
  const editingColumn = dialog.value?.kind === "column" ? dialog.value : undefined;
  const deleting = dialog.value?.kind === "delete" ? dialog.value.row : undefined;
  const renaming = dialog.value?.kind === "renameView" ? dialog.value.view : undefined;
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((m) => m.action === "update");
  const canDelete = canManageAccess && Boolean(onDeleted);
  const renamable = editable ? view : undefined;
  const openDialog = (next: PaneDialog) => {
    const show = () => {
      mutation.reset();
      dialog.open(next);
    };
    if (next.kind !== "column" && next.kind !== "saveView" && next.kind !== "renameView")
      return show();
    let body = view
      ? `Update saved view ${JSON.stringify(view.name)} (ID: ${view.id}) in`
      : "Save a new view in";
    if (next.kind === "column")
      body = next.column
        ? `Update column ${JSON.stringify(next.column.name)} (ID: ${next.column.id}) in`
        : "Add a column to";
    else if (next.kind === "renameView")
      body = `Rename saved view ${JSON.stringify(next.view.name)} (ID: ${next.view.id}) in`;
    askAgent(
      recordPrompt("table", table.entityId, table.name, (token) =>
        next.kind === "saveView"
          ? `${body} ${token} using these exact filters, sort and visible column IDs: ${JSON.stringify({ filters: input.filters, sort, visibleColumnIds: visible })}. View name: ${view ? JSON.stringify(view.name) : ""}`
          : `${body} ${token}. ${next.kind === "renameView" ? "New view name" : "Column name and changes"}: `,
      ),
      show,
    );
  };
  const dialogProps = { pending: mutation.isPending, error: mutation.error, onClose: dialog.close };
  const ShareIcon = canManageAccess ? UserPlus : Users;
  const rowCount = `${table.rowCount.toLocaleString()} ${table.rowCount === 1 ? "row" : "rows"}`;
  return (
    <PageView
      scroll="content"
      header={
        <PageHeader
          leading={back}
          mobileSearch
          title={table.name}
          description={rowCount}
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
              <ResponsiveAction
                label={canManageAccess ? "Share" : "View access"}
                icon={<ShareIcon aria-hidden="true" />}
                onClick={() => openDialog({ kind: "share" })}
              />
              {editable && (
                <>
                  <ResponsiveAction
                    label="Add column"
                    icon={<BetweenVerticalEnd aria-hidden="true" />}
                    onClick={() => openDialog({ kind: "column", baseVersion: table.schemaVersion })}
                  />
                  <ResponsiveAction
                    label="New row"
                    variant="default"
                    icon={<Plus aria-hidden="true" />}
                    disabled={mutation.isPending}
                    onClick={() => writes.addRow(table.schemaVersion)}
                  />
                </>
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
              <OptionSelect
                trigger={{ ref: viewSelect, "aria-label": "Saved view" }}
                value={view?.id ?? ""}
                onChange={chooseView}
                options={[
                  { value: "", label: "All rows" },
                  ...table.views.map((item) => ({ value: item.id, label: item.name })),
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
                        <OptionSelect
                          trigger={{ id: "primary-column" }}
                          value={table.primaryColumnId ?? ""}
                          disabled={mutation.isPending}
                          onChange={(next) => {
                            mutation.reset();
                            void updateSchema(table.schemaVersion, {
                              primaryColumnId: next || null,
                            }).catch(() => {});
                          }}
                          options={[
                            { value: "", label: "No title" },
                            ...table.columns
                              .filter(canTitleRows)
                              .map((col) => ({ value: col.id, label: col.name })),
                          ]}
                        />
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
                        <div className="min-w-0">
                          <Label>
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
                        </div>
                        {editable && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              openDialog({
                                kind: "column",
                                column,
                                baseVersion: table.schemaVersion,
                              })
                            }
                          >
                            Edit
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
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
          pagination={pages.tablePagination(rows.data?.nextCursor, {
            pageSize: pageSize ?? 1,
            onFitPageSize:
              fixedPageSize === undefined
                ? (fit) => {
                    const next = Math.min(fit, maxPageSize);
                    if (next === pageSize) return;
                    setPageSize(next);
                    pages.reset();
                  }
                : undefined,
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
          })}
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
            if (!exists) setQuery((cur) => ({ ...cur, visible: [...cur.visible, column.id] }));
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
                  views: table.views.map((item) =>
                    item.id === renaming.id ? { ...renaming, name } : item,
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
                  views: [...table.views.filter((item) => item.id !== saved.id), saved],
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
    </PageView>
  );
}
