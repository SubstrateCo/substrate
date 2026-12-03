import {
  canTitleRows,
  type TableColumn,
  type TableFilter,
  type TablesWrite,
  type TableView,
} from "@substrate/contracts/tables/input";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { ColumnForm } from "./column-form";
import type { SaveCell } from "./editable-cell";
import { fromTableFilters, tableFilterFields, toTableFilters } from "./filters";
import { ShareTableDialog } from "./share-table-dialog";
import { TableGrid } from "./table-grid";
import type { DataRow, TableDetail } from "./types";
import { mutateTables } from "@/api/tables/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ErrorState } from "@/components/feedback/error-state";
import { FormDialog } from "@/components/feedback/form-dialog";
import { FilterBar, type FilterValue } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { PageToolbar } from "@/components/layout/page-layout";
import { useCursorPages } from "@/components/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { tableRowsQueryOptions } from "@/queries/tables/options";
import { invalidateTableViews } from "@/queries/targets";
import { Columns3, Plus, UserPlus, Users } from "lucide-react";

/** The server returns at most 100 rows per page. */
const maxPageSize = 100;

export function TablePane({
  organizationId,
  detail,
  onOpenRow,
}: {
  organizationId: string;
  detail: TableDetail;
  onOpenRow: (row: DataRow) => void;
}) {
  const { table, actors } = detail;
  const editable = table.level === "edit" || table.level === "owner";
  const client = useQueryClient();
  const pages = useCursorPages<string>();
  const [filters, setFilters] = useState<FilterValue>({});
  const [additional, setAdditional] = useState<TableFilter[]>([]);
  const [sort, setSort] = useState<TableView["sort"]>(null);
  const [visible, setVisible] = useState(table.columns.map((column) => column.id));
  const [viewId, setViewId] = useState("");
  const [viewBaseVersion, setViewBaseVersion] = useState(table.schemaVersion);
  const [dirty, setDirty] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const [viewName, setViewName] = useState("");
  const [editingColumn, setEditingColumn] = useState<TableColumn | "new" | null>(null);
  const [columnBaseVersion, setColumnBaseVersion] = useState(table.schemaVersion);
  const [deleting, setDeleting] = useState<DataRow | null>(null);
  const [sharing, setSharing] = useState(false);
  const [pageSize, setPageSize] = useState<number>();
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
    onSettled: async (_data, _error, input) => {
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
    const view = table.views.find((view) => view.id === id);
    const parsed = fromTableFilters(table.columns, view?.filters ?? []);
    setFilters(parsed.value);
    setAdditional(parsed.additional);
    setSort(view?.sort ?? null);
    setVisible(view?.visibleColumnIds ?? table.columns.map((column) => column.id));
    setViewId(id);
    setViewName(view?.name ?? "");
    setDirty(false);
    setViewBaseVersion(table.schemaVersion);
    pages.reset();
  };
  const selectedColumns = visible.flatMap((id) =>
    table.columns.filter((column) => column.id === id),
  );
  const dialogActive = !!editingColumn || savingView || !!deleting || sharing;
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((mutation) => mutation.action === "update");
  const showWriteError = mutation.error && !dialogActive && !cellWrite;
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4" aria-label={table.name}>
      <PageHeader
        title={table.name}
        description={`${table.rowCount.toLocaleString()} / 10,000 rows · all columns optional`}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                mutation.reset();
                setSharing(true);
              }}
            >
              {table.level === "owner" ? (
                <UserPlus aria-hidden="true" />
              ) : (
                <Users aria-hidden="true" />
              )}
              {table.level === "owner" ? "Share" : "View access"}
            </Button>
            {editable && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  mutation.reset();
                  setColumnBaseVersion(table.schemaVersion);
                  setEditingColumn("new");
                }}
              >
                Add column
              </Button>
            )}
            {editable && (
              <Button
                size="sm"
                disabled={mutation.isPending || table.rowCount >= 10_000}
                onClick={() =>
                  mutation.mutate({
                    action: "mutateRows",
                    organizationId,
                    tableId: table.entityId,
                    expectedSchemaVersion: table.schemaVersion,
                    requestId: crypto.randomUUID(),
                    mutations: [{ action: "create", values: {} }],
                  })
                }
              >
                <Plus aria-hidden="true" />
                New row
              </Button>
            )}
          </>
        }
      />
      <PageToolbar>
        <NativeSelect
          aria-label="Saved view"
          value={viewId}
          onChange={(event) => chooseView(event.target.value)}
        >
          <NativeSelectOption value="">All rows</NativeSelectOption>
          {table.views.map((view) => (
            <NativeSelectOption key={view.id} value={view.id}>
              {view.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button variant="ghost" size="sm" onClick={() => chooseView(viewId)}>
          Reload view
        </Button>
        {editable && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              mutation.reset();
              setSavingView(true);
            }}
          >
            {dirty ? "Save view changes" : "Save view"}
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
                          if (viewBaseVersion === baseVersion && "schemaVersion" in result)
                            setViewBaseVersion(result.schemaVersion);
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
                      onCheckedChange={(checked) => {
                        setVisible(
                          checked
                            ? [...visible, column.id]
                            : visible.filter((id) => id !== column.id),
                        );
                        setDirty(true);
                        pages.reset();
                      }}
                    />
                    <span className="truncate">{column.name}</span>
                  </Label>
                  {editable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        mutation.reset();
                        setColumnBaseVersion(table.schemaVersion);
                        setEditingColumn(column);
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
      </PageToolbar>
      <FilterBar
        fields={tableFilterFields(table.columns, actors).filter(
          (field) => !additional.some((filter) => filter.fieldId === field.id),
        )}
        value={filters}
        onValueChange={(value) => {
          setFilters(value);
          setDirty(true);
          pages.reset();
        }}
      />
      {additional.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">
            {additional.length} advanced saved filters remain active.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAdditional([]);
              setDirty(true);
              pages.reset();
            }}
          >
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
          setDeleting(row);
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
          onFitPageSize: fitPageSize,
          onPageChange: (next) =>
            next < pages.pageIndex
              ? pages.previous()
              : rows.data?.nextCursor && pages.next(rows.data.nextCursor),
          sorting: {
            value: sort ? [{ id: sort.fieldId, desc: sort.direction === "desc" }] : [],
            onChange: (value) => {
              const first = value.at(0);
              setSort(first ? { fieldId: first.id, direction: first.desc ? "desc" : "asc" } : null);
              setDirty(true);
              pages.reset();
            },
          },
        }}
      />
      {editingColumn && (
        <ColumnForm
          column={editingColumn === "new" ? undefined : editingColumn}
          pending={mutation.isPending}
          onClose={() => setEditingColumn(null)}
          onSave={async (column) => {
            const exists = table.columns.some((existing) => existing.id === column.id);
            const result = await write({
              action: "updateTable",
              organizationId,
              tableId: table.entityId,
              requestId: crypto.randomUUID(),
              expectedSchemaVersion: columnBaseVersion,
              columns: exists
                ? table.columns.map((existing) => (existing.id === column.id ? column : existing))
                : [...table.columns, column],
            });
            if (viewBaseVersion === columnBaseVersion && "schemaVersion" in result)
              setViewBaseVersion(result.schemaVersion);
            if (!exists) {
              setVisible([...visible, column.id]);
              setDirty(true);
            }
          }}
        />
      )}
      {sharing && (
        <ShareTableDialog
          detail={detail}
          pending={mutation.isPending}
          onClose={() => setSharing(false)}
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
      {savingView && (
        <FormDialog
          title="Save view"
          description="Save these filters, sort and visible columns for everyone who can open this table. A view does not change access."
          saveLabel="Save view"
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setSavingView(false)}
          onSubmit={async () => {
            const view: TableView = {
              id: viewId || crypto.randomUUID(),
              name: viewName,
              filters: input.filters,
              sort,
              visibleColumnIds: visible,
            };
            try {
              await write({
                action: "updateTable",
                organizationId,
                tableId: table.entityId,
                requestId: crypto.randomUUID(),
                expectedSchemaVersion: viewBaseVersion,
                views: [...table.views.filter((existing) => existing.id !== view.id), view],
              });
              setViewId(view.id);
              setDirty(false);
              setViewBaseVersion(viewBaseVersion + 1);
              setSavingView(false);
            } catch {
              /* Keep the view draft and show the mutation error. */
            }
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="view-name">View name</Label>
            <Input
              id="view-name"
              value={viewName}
              maxLength={100}
              onChange={(event) => setViewName(event.target.value)}
            />
          </div>
        </FormDialog>
      )}
      {deleting && (
        <ConfirmDialog
          destructive
          title="Delete row?"
          description={`Delete row ${deleting.entityId}? A stale row version will stop this action.`}
          confirmLabel="Delete row"
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setDeleting(null)}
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
              .then(() => setDeleting(null))
              .catch(() => {});
          }}
        />
      )}
    </section>
  );
}
