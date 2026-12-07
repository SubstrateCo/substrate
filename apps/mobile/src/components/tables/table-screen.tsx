import { permissionLabels, permissionVerbs } from "@substrate/contracts/access/levels";
import {
  sameViewQuery,
  toTableFilters,
  viewQuery,
  type ViewQuery,
} from "@substrate/contracts/tables/filters";
import { viewFormSchema } from "@substrate/contracts/tables/forms";
import type { TableColumn, TablesWrite, TableView } from "@substrate/contracts/tables/input";

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useRef, useState } from "react";
import { View } from "react-native";

import type { SaveCell } from "./cell-edit-sheet";
import { CellEditSheet } from "./cell-edit-sheet";
import { ColumnForm } from "./column-form";
import { ColumnsSheet } from "./columns-sheet";
import { NameForm } from "./name-form";
import { TableFilterBar, tableFilterFields } from "./table-filters";
import { RowGrid, RowList } from "./table-rows";
import { ShareAccessSheet } from "@/components/crm/records/share-access-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { ScreenHeader } from "@/components/workspace/screen";
import { newRequestId } from "@/features/records/format";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import { ActionSheet, ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows, MutationError } from "@/features/records/ui/states";
import { forgetTable, tableQueries, useTablesWrite } from "@/features/tables/queries";
import { tableRequests, type DataRow, type TableDetail } from "@/features/tables/requests";
import { openRow } from "@/features/tables/routes";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { ArrowUpDown, Columns3, Ellipsis, List, Plus, Sheet } from "lucide-react-native";
import { z } from "zod";

const rowLimit = 10_000;
/** What a row write resolves to: the rows it wrote. */
const createdRows = z.object({ rows: z.array(z.object({ entityId: z.string() })) });
const nobody: never[] = [];

/** A table pushed from the list: its rows, views, filters and columns. */
export function TableScreen({
  scope,
  tableId,
  viewId,
  onBack,
}: {
  scope: QueryScope;
  tableId: string;
  viewId?: string;
  onBack: () => void;
}) {
  const detail = useQuery(tableQueries.table(scope, tableId));
  if (detail.isPending)
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title="Table" onBack={onBack} />
        <LoadingRows label="Loading table" />
      </View>
    );
  if (detail.isError)
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title="Table" onBack={onBack} />
        <ErrorState error={detail.error} noun="table" onRetry={() => void detail.refetch()} />
      </View>
    );
  return <TablePane scope={scope} table={detail.data.table} viewId={viewId} onBack={onBack} />;
}

type PaneDialog =
  | { kind: "column"; column?: TableColumn; baseVersion: number }
  | { kind: "columns" }
  | { kind: "views" }
  | { kind: "sort" }
  | { kind: "menu" }
  | { kind: "saveView" }
  | { kind: "share" }
  | { kind: "deleteTable" }
  | { kind: "rowActions"; row: DataRow }
  | { kind: "delete"; row: DataRow }
  | { kind: "cell"; row: DataRow; column: TableColumn };

function TablePane({
  scope,
  table,
  viewId,
  onBack,
}: {
  scope: QueryScope;
  table: TableDetail;
  viewId?: string;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const editable = table.level === "edit" || table.level === "owner";
  const owner = table.level === "owner";
  const [selectedViewId, setSelectedViewId] = useState(viewId);
  const view = table.views.find((item) => item.id === selectedViewId);
  const [query, setQuery] = useState<ViewQuery>(() => viewQuery(table.columns, view));
  const { filters, additional, sort, visible } = query;
  const dirty = !sameViewQuery(table.columns, query, viewQuery(table.columns, view));
  /** The schema version the selected view was read at; saving the view expects it. */
  const viewBaseVersion = useRef(table.schemaVersion);
  const [dialog, setDialog] = useState<PaneDialog | null>(null);
  const [mode, setMode] = useState<"list" | "grid">("list");
  const assigns = table.columns.some((column) => column.type === "actor");
  // People come only for a table with a People column; sharing needs them for any table.
  const people = useQuery({
    ...tableQueries.people(scope, table.entityId),
    enabled: assigns || dialog?.kind === "share",
  });
  const actors = people.data ?? nobody;
  const input = {
    tableId: table.entityId,
    filters: [...toTableFilters(table.columns, filters), ...additional],
    sort,
    columnIds: visible,
  };
  const rows = useInfiniteQuery(tableQueries.rows(scope, input));
  const mutation = useTablesWrite(scope);
  const write = (data: TablesWrite) => mutation.mutateAsync(data);
  const close = () => setDialog(null);
  const open = (next: PaneDialog) => {
    mutation.reset();
    setDialog(next);
  };
  const changeQuery = (change: Partial<ViewQuery>) => setQuery({ ...query, ...change });
  const chooseView = (id: string) => {
    setQuery(
      viewQuery(
        table.columns,
        table.views.find((item) => item.id === id),
      ),
    );
    setSelectedViewId(id || undefined);
    viewBaseVersion.current = table.schemaVersion;
  };
  const saveCell: SaveCell = ({ rowId, expectedVersion, expectedSchemaVersion, columnId, value }) =>
    write({
      action: "mutateRows",
      organizationId: scope.organizationId,
      tableId: table.entityId,
      requestId: newRequestId(),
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
  const toggle = (row: DataRow, column: TableColumn) => {
    haptic("selection");
    const feedback = captureToast();
    saveCell({
      rowId: row.entityId,
      expectedVersion: row.version,
      expectedSchemaVersion: table.schemaVersion,
      columnId: column.id,
      value: row.values[column.id] !== true,
    }).catch(() => feedback.error("Your change couldn’t be saved. Try again."));
  };
  const newRow = () =>
    write({
      action: "mutateRows",
      organizationId: scope.organizationId,
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      requestId: newRequestId(),
      mutations: [{ action: "create", values: {} }],
    })
      .then((result) => {
        haptic("success");
        // The new row opens, so its first cell can be filled in at once.
        const created = createdRows.safeParse(result).data?.rows.at(0);
        if (created) openRow(created.entityId);
      })
      .catch(() => {});
  const setPrimary = (primaryColumnId: string | null) => {
    const baseVersion = table.schemaVersion;
    write({
      action: "updateTable",
      organizationId: scope.organizationId,
      tableId: table.entityId,
      requestId: newRequestId(),
      expectedSchemaVersion: baseVersion,
      primaryColumnId,
    })
      .then((result) => {
        if (viewBaseVersion.current === baseVersion && "schemaVersion" in result)
          viewBaseVersion.current = result.schemaVersion;
      })
      .catch(() => {});
  };
  const selectedColumns = visible.flatMap((id) =>
    table.columns.filter((column) => column.id === id),
  );
  const cellWrite =
    mutation.variables?.action === "mutateRows" &&
    mutation.variables.mutations.every((item) => item.action === "update");
  const showWriteError = mutation.error && !dialog && !cellWrite;
  const sortColumn = table.columns.find((column) => column.id === sort?.fieldId);
  const rowProps = {
    query: rows,
    columns: selectedColumns,
    primaryColumnId: table.primaryColumnId,
    actors,
    editable,
    onOpen: (row: DataRow) => openRow(row.entityId),
    onActions: (row: DataRow) => open({ kind: "rowActions", row }),
    onDelete: (row: DataRow) => open({ kind: "delete", row }),
  };
  const header = (
    <View>
      <Text className="px-4 pt-3 text-sm text-muted-foreground">
        {`${table.rowCount.toLocaleString()} / 10,000 rows · all columns optional`}
      </Text>
      <View className="flex-row flex-wrap items-center gap-2 px-4 py-2">
        <Button variant="outline" size="sm" onPress={() => open({ kind: "views" })}>
          <Text numberOfLines={1}>{view?.name ?? "All rows"}</Text>
        </Button>
        <Button variant="outline" size="sm" onPress={() => open({ kind: "columns" })}>
          <Icon as={Columns3} />
          <Text>Columns</Text>
        </Button>
        <Button
          variant="outline"
          size="sm"
          onPress={() => open({ kind: "sort" })}
          accessibilityLabel={sortColumn ? `Sorted by ${sortColumn.name}` : "Sort"}
        >
          <Icon as={ArrowUpDown} />
          <Text numberOfLines={1}>{sortColumn ? sortColumn.name : "Sort"}</Text>
        </Button>
        {editable && dirty ? (
          <Button variant="outline" size="sm" onPress={() => open({ kind: "saveView" })}>
            <Text>Save view changes</Text>
          </Button>
        ) : null}
        <View className="ml-auto">
          <SegmentedControl
            accessibilityLabel="Layout"
            iconOnly
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "list", label: "List", icon: List },
              { value: "grid", label: "Grid", icon: Sheet },
            ]}
          />
        </View>
      </View>
      <TableFilterBar
        fields={tableFilterFields(table.columns, actors).filter(
          (field) => !additional.some((filter) => filter.fieldId === field.id),
        )}
        value={filters}
        onChange={(value) => changeQuery({ filters: value })}
      />
      {additional.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <Text className="text-sm text-muted-foreground">
            {additional.length} advanced saved filters remain active.
          </Text>
          <Button variant="outline" size="sm" onPress={() => changeQuery({ additional: [] })}>
            <Text>Remove advanced filters</Text>
          </Button>
        </View>
      ) : null}
      {showWriteError ? (
        <View className="px-4 pt-2">
          <Text className="text-sm font-medium">Change was not confirmed</Text>
          <MutationError error={mutation.error} />
        </View>
      ) : null}
    </View>
  );
  return (
    <View className="flex-1 bg-surface" testID="table-pane">
      <ScreenHeader title={table.name} onBack={onBack}>
        {editable ? (
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="New row"
            disabled={mutation.isPending || table.rowCount >= rowLimit}
            onPress={() => void newRow()}
          >
            <Icon as={Plus} />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="More table actions"
          onPress={() => open({ kind: "menu" })}
        >
          <Icon as={Ellipsis} />
        </Button>
      </ScreenHeader>
      {mode === "list" ? (
        <RowList {...rowProps} header={header} />
      ) : (
        <RowGrid
          {...rowProps}
          header={header}
          sort={sort}
          onSort={(next) => changeQuery({ sort: next })}
          onEditCell={(row, column) => open({ kind: "cell", row, column })}
          onToggle={toggle}
        />
      )}
      {dialog?.kind === "menu" ? (
        <ActionSheet
          title={table.name}
          onClose={close}
          actions={[
            {
              label: owner ? "Share" : "View access",
              onPress: () => open({ kind: "share" }),
            },
            ...(editable
              ? [
                  {
                    label: "Add column",
                    onPress: () => open({ kind: "column", baseVersion: table.schemaVersion }),
                  },
                  {
                    label: dirty ? "Save view changes" : "Save view",
                    onPress: () => open({ kind: "saveView" }),
                  },
                ]
              : []),
            { label: "Reload view", onPress: () => chooseView(view?.id ?? "") },
            ...recordLinkActions(scope.organizationId, { kind: "table", id: table.entityId }),
            ...(owner
              ? [
                  {
                    label: "Delete table",
                    destructive: true,
                    onPress: () => open({ kind: "deleteTable" }),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
      {dialog?.kind === "views" ? (
        <PickerSheet
          title="Saved view"
          value={view?.id ?? ""}
          choices={[
            { value: "", label: "All rows" },
            ...table.views.map((item) => ({ value: item.id, label: item.name })),
          ]}
          onSelect={chooseView}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "sort" ? (
        <PickerSheet
          title="Sort"
          value={sort ? `${sort.fieldId}:${sort.direction}` : ""}
          choices={[
            { value: "", label: "No sort" },
            // The server does not sort record cells.
            ...table.columns
              .filter((column) => column.type !== "record")
              .flatMap((column) => [
                { value: `${column.id}:asc`, label: `${column.name}, ascending` },
                { value: `${column.id}:desc`, label: `${column.name}, descending` },
              ]),
          ]}
          onSelect={(value) => {
            const [fieldId, direction] = value.split(":");
            changeQuery({
              sort:
                fieldId && (direction === "asc" || direction === "desc")
                  ? { fieldId, direction }
                  : null,
            });
          }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "columns" ? (
        <ColumnsSheet
          columns={table.columns}
          primaryColumnId={table.primaryColumnId}
          visible={visible}
          editable={editable}
          pending={mutation.isPending}
          onVisibleChange={(next) => changeQuery({ visible: next })}
          onPrimaryChange={setPrimary}
          onEdit={(column) => open({ kind: "column", column, baseVersion: table.schemaVersion })}
          onAdd={() => open({ kind: "column", baseVersion: table.schemaVersion })}
          onClose={() => setDialog((current) => (current?.kind === "columns" ? null : current))}
        />
      ) : null}
      {dialog?.kind === "column" ? (
        <ColumnForm
          scope={scope}
          column={dialog.column}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={close}
          onSave={(column) => {
            const { baseVersion } = dialog;
            const exists = table.columns.some((existing) => existing.id === column.id);
            write({
              action: "updateTable",
              organizationId: scope.organizationId,
              tableId: table.entityId,
              requestId: newRequestId(),
              expectedSchemaVersion: baseVersion,
              columns: exists
                ? table.columns.map((existing) => (existing.id === column.id ? column : existing))
                : [...table.columns, column],
            })
              .then((result) => {
                if (viewBaseVersion.current === baseVersion && "schemaVersion" in result)
                  viewBaseVersion.current = result.schemaVersion;
                if (!exists)
                  setQuery((current) => ({ ...current, visible: [...current.visible, column.id] }));
                close();
              })
              .catch(() => {});
          }}
        />
      ) : null}
      {dialog?.kind === "share" ? (
        <ShareAccessSheet
          name={table.name}
          canManage={owner}
          description="Share the whole table, not individual rows or views. Assignment alone never grants access."
          effect={(person, level) =>
            `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose direct access to"} ${table.name} and all its rows. Agents use their owner's access.`
          }
          outcome={(level) => `can now ${permissionVerbs[level]} this table`}
          labels={permissionLabels}
          people={(people.data ?? []).filter((actor) => actor.type === "human")}
          loading={people.isPending}
          loadError={people.error}
          onRetry={() => void people.refetch()}
          members={table.members}
          onSave={async (actorEntityId, level) => {
            await tableRequests.mutate({
              action: "shareTable",
              organizationId: scope.organizationId,
              tableId: table.entityId,
              requestId: newRequestId(),
              actorEntityId,
              level,
            });
          }}
          onSettled={() =>
            void client.invalidateQueries({
              queryKey: tableQueries.table(scope, table.entityId).queryKey,
            })
          }
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "saveView" ? (
        <NameForm
          title="Save view"
          description="Save these filters, sort and visible columns for everyone who can open this table. A view does not change access."
          saveLabel="Save view"
          label="View name"
          maxLength={100}
          schema={viewFormSchema}
          name={view?.name ?? ""}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={close}
          onSave={(name) => {
            const saved: TableView = {
              id: view?.id ?? newRequestId(),
              name,
              filters: input.filters,
              sort,
              visibleColumnIds: visible,
            };
            const baseVersion = viewBaseVersion.current;
            write({
              action: "updateTable",
              organizationId: scope.organizationId,
              tableId: table.entityId,
              requestId: newRequestId(),
              expectedSchemaVersion: baseVersion,
              views: [...table.views.filter((existing) => existing.id !== saved.id), saved],
            })
              .then(() => {
                setSelectedViewId(saved.id);
                viewBaseVersion.current = baseVersion + 1;
                haptic("success");
                close();
              })
              .catch(() => {});
          }}
        />
      ) : null}
      {dialog?.kind === "rowActions" ? (
        <ActionSheet
          title={dialog.row.title}
          onClose={close}
          actions={[
            { label: "Open row", onPress: () => openRow(dialog.row.entityId) },
            ...(editable
              ? [
                  {
                    label: "Delete row",
                    destructive: true,
                    onPress: () => open({ kind: "delete", row: dialog.row }),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <ConfirmSheet
          destructive
          title="Delete row?"
          description={`Delete row ${dialog.row.entityId}? A stale row version will stop this action.`}
          confirmLabel="Delete row"
          pending={mutation.isPending}
          error={mutation.error}
          onCancel={close}
          onConfirm={() => {
            write({
              action: "mutateRows",
              organizationId: scope.organizationId,
              tableId: table.entityId,
              requestId: newRequestId(),
              expectedSchemaVersion: table.schemaVersion,
              mutations: [
                {
                  action: "delete",
                  rowId: dialog.row.entityId,
                  expectedVersion: dialog.row.version,
                },
              ],
            })
              .then(close)
              .catch(() => {});
          }}
        />
      ) : null}
      {dialog?.kind === "deleteTable" ? (
        <ConfirmSheet
          destructive
          title={`Delete "${table.name}"?`}
          description="The table and all its rows are deleted for good. This cannot be undone."
          confirmLabel="Delete table"
          pending={mutation.isPending}
          error={mutation.error}
          onCancel={close}
          onConfirm={() => {
            write({
              action: "deleteTable",
              organizationId: scope.organizationId,
              tableId: table.entityId,
            })
              .then(() => {
                close();
                onBack();
                void forgetTable(client, scope, table.entityId);
              })
              .catch(() => {});
          }}
        />
      ) : null}
      {dialog?.kind === "cell" ? (
        <CellEditSheet
          scope={scope}
          column={dialog.column}
          row={
            rows.data?.pages
              .flatMap((page) => page.rows)
              .find((row) => row.entityId === dialog.row.entityId) ?? dialog.row
          }
          schemaVersion={table.schemaVersion}
          actors={actors}
          onSave={saveCell}
          onClose={close}
        />
      ) : null}
    </View>
  );
}
