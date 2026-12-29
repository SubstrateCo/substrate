import { recordCapabilities } from "@substrate/contracts/access/capabilities";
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
import { fromTableFilters, tableFilterFields, toTableFilters } from "./filters";
import { TableGrid } from "./grid/table-grid";
import { NamedBehaviorMenu } from "./named-behavior-menu";
import { TableDetailsForm } from "./table-details-form";
import type { DataRow, TableDetail } from "./types";
import { viewChanged, viewQuery, type ViewQuery } from "./view-query";
import type { listTables } from "@/api/tables/requests";
import { useCursorPages } from "@/components/data-table";
import type { AppColumnMeta } from "@/components/data-table/table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ResponsiveAction } from "@/components/feedback/actions/responsive-action";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar, ViewOptionControl } from "@/components/filters";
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
import { usePhone } from "@/hooks/media/use-media-query";
import { useArchiveRecord } from "@/queries/records/archive";
import { useTableWrites } from "@/queries/tables/mutations";
import { tablePeopleQueryOptions, tableRowsQueryOptions } from "@/queries/tables/options";
import {
  ArrowDown,
  ArrowUp,
  Archive,
  BetweenVerticalEnd,
  Columns3,
  ListFilter,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";

const maxPageSize = 100;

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
  pageSize: fixedPageSize,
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
  const pages = useCursorPages<string>();
  const [ownViewId, setOwnViewId] = useState(viewId);
  const selectedViewId = onViewChange ? viewId : ownViewId;
  const selectView = onViewChange ?? setOwnViewId;
  const view = table.views.find((item) => item.id === selectedViewId);
  const [query, setQuery] = useState(() => viewQuery(table.columns, view));
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const { filters, additional, sort, visible } = query;
  const dirty = viewChanged(table.columns, query, view);
  const viewBaseVersion = useRef(table.schemaVersion);
  const dialog = useStateDialog<PaneDialog>();
  const people = useQuery({
    ...tablePeopleQueryOptions(organizationId, table.entityId),
    enabled: dialog.value?.kind === "share",
  });
  const [pageSize, setPageSize] = useState(fixedPageSize);
  const [widths, setWidths] = useState<Record<string, AppColumnMeta["width"]>>({});
  const changeQuery = (change: Partial<ViewQuery>) => {
    if ("filters" in change || "additional" in change) setSelectedRuleId("");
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
  const archiveMutation = useArchiveRecord(organizationId, "tables");
  const { mutation } = writes;
  const updateSchema = async (
    expectedSchemaVersion: number,
    change: Pick<
      UpdateTable,
      "columns" | "primaryColumnId" | "views" | "name" | "description" | "aliases" | "terms"
    >,
  ) => {
    const result = await writes.updateSchema(expectedSchemaVersion, change);
    if (viewBaseVersion.current === expectedSchemaVersion && "schemaVersion" in result)
      viewBaseVersion.current = result.schemaVersion;
  };
  const chooseView = (id: string) => {
    setSelectedRuleId("");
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
  const activeColumns = table.columns.filter((column) => !column.retired);
  const byId = new Map(activeColumns.map((column) => [column.id, column]));
  const positions = new Map(visible.map((id, index) => [id, index]));
  const selectedColumns = visible.flatMap((id) => byId.get(id) ?? []);
  const orderedColumns = [
    ...selectedColumns,
    ...activeColumns.filter((column) => !positions.has(column.id)),
  ];
  const moveColumn = (id: string, direction: number) => {
    const index = positions.get(id);
    if (index === undefined) return;
    const target = index + direction;
    if (target < 0 || target >= visible.length) return;
    const next = [...visible];
    [next[index], next[target]] = [next[target]!, next[index]!];
    changeQuery({ visible: next });
  };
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
                  onValueChange={(id) => {
                    const rule = table.rules.find((item) => item.id === id);
                    const next = fromTableFilters(table.columns, rule?.filters ?? []);
                    changeQuery({ filters: next.value, additional: next.additional });
                    setSelectedRuleId(id);
                  }}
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
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm">
                    <Columns3 aria-hidden="true" />
                    Columns
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" width="wide" collisionPadding={16}>
                  <div className="grid max-h-96 gap-3 overflow-y-auto">
                    {canManageAccess && (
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
                    {activeColumns.length === 0 && (
                      <p className="text-sm text-muted-foreground">No columns yet.</p>
                    )}
                    {orderedColumns.map((column) => (
                      <div key={column.id} className="flex min-w-0 items-center gap-2">
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-1">
                          <div className="min-w-0">
                            <Label>
                              <Checkbox
                                checked={positions.has(column.id)}
                                disabled={visible.length === 1 && visible[0] === column.id}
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
                          <div className="flex items-center gap-0.5">
                            {positions.has(column.id) && (
                              <>
                                <IconAction
                                  size="icon-xs"
                                  label={`Move ${column.name} left`}
                                  disabled={positions.get(column.id) === 0}
                                  onClick={() => moveColumn(column.id, -1)}
                                >
                                  <ArrowUp aria-hidden="true" />
                                </IconAction>
                                <IconAction
                                  size="icon-xs"
                                  label={`Move ${column.name} right`}
                                  disabled={positions.get(column.id) === visible.length - 1}
                                  onClick={() => moveColumn(column.id, 1)}
                                >
                                  <ArrowDown aria-hidden="true" />
                                </IconAction>
                              </>
                            )}
                            {canManageAccess && (
                              <IconAction
                                size="icon-xs"
                                label={`Edit ${column.name}`}
                                onClick={() =>
                                  openDialog({
                                    kind: "column",
                                    column,
                                    baseVersion: table.schemaVersion,
                                  })
                                }
                              >
                                <Pencil aria-hidden="true" />
                              </IconAction>
                            )}
                          </div>
                        </div>
                        {positions.has(column.id) && (
                          <OptionSelect
                            trigger={{ "aria-label": `${column.name} width` }}
                            value={widths[column.id] ?? "w-44"}
                            onChange={(value) => {
                              setWidths({ ...widths, [column.id]: value });
                            }}
                            options={[
                              { value: "w-28", label: "Narrow" },
                              { value: "w-44", label: "Medium" },
                              { value: "w-56", label: "Wide" },
                            ]}
                          />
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
          tableEntityId={table.entityId}
          columns={selectedColumns}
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
              if (renaming) {
                await updateSchema(table.schemaVersion, {
                  views: table.views.map((item) =>
                    item.id === renaming.id ? { ...item, name } : item,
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
