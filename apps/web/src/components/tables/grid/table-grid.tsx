import type { TableColumn } from "@substrate/contracts/tables/input";

import { createContext, useContext, useMemo } from "react";

import type { DataRow, TableActor } from "../types";
import { EditableCell, type SaveCell } from "./editable-cell";
import { RowAction } from "@/components/layout/actions/row-actions";
import { AppTable, createAppColumnHelper, type AppTablePagination } from "@/components/table";
import { Heading1, PanelRightOpen, Table2, Trash2 } from "lucide-react";

const helper = createAppColumnHelper<DataRow>();
type GridEditing = {
  columns: TableColumn[];
  actors: TableActor[];
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
};
const GridContext = createContext<GridEditing | null>(null);
function useGrid() {
  const grid = useContext(GridContext);
  if (!grid) throw new Error("Table cells require a table grid.");
  return grid;
}
function TypedValueCell({ row, column }: { row: { original: DataRow }; column: { id: string } }) {
  const grid = useGrid();
  const definition = grid.columns.find((definition) => definition.id === column.id);
  if (!definition) return null;
  return (
    <EditableCell
      column={definition}
      row={row.original}
      actors={grid.actors}
      schemaVersion={grid.schemaVersion}
      editable={grid.editable}
      onSave={grid.onSave}
    />
  );
}
function PrimaryHeader({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Heading1 aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
      <span className="sr-only">(row title)</span>
    </span>
  );
}
function gridColumns(columns: TableColumn[], primaryColumnId: string | null) {
  return helper.columns(
    columns.map((column) =>
      helper.accessor((row) => row.values[column.id], {
        id: column.id,
        header:
          column.id === primaryColumnId ? () => <PrimaryHeader name={column.name} /> : column.name,
        meta: { width: "w-56", align: column.type === "number" ? "end" : "start" },
        // The server does not sort record cells.
        enableSorting: column.type !== "record",
        cell: TypedValueCell,
      }),
    ),
  );
}

export function TableGrid({
  columns,
  primaryColumnId,
  rows,
  actors,
  schemaVersion,
  editable,
  onSave,
  onOpen,
  onDelete,
  loading,
  fetching,
  error,
  onRetry,
  pagination,
}: {
  columns: TableColumn[];
  /** The column whose cells title the rows; its header is marked. */
  primaryColumnId: string | null;
  rows: DataRow[];
  actors: TableActor[];
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
  onOpen: (row: DataRow) => void;
  onDelete: (row: DataRow) => void;
  loading: boolean;
  fetching: boolean;
  error: Error | null;
  onRetry: () => void;
  pagination: AppTablePagination;
}) {
  const definitions = useMemo(
    () => gridColumns(columns, primaryColumnId),
    [columns, primaryColumnId],
  );
  return (
    <GridContext value={{ columns, actors, schemaVersion, editable, onSave }}>
      <AppTable
        name="table rows"
        columns={definitions}
        data={rows}
        getRowId={(row) => row.entityId}
        loading={loading}
        fetching={fetching}
        error={error}
        onRetry={onRetry}
        pagination={pagination}
        empty={{
          icon: Table2,
          title: "No rows to show",
          description: "Add a row or change the filters. Rows do not require a title.",
        }}
        rowActions={{
          pinned: true,
          label: (row) => `Actions for row ${row.entityId}`,
          width: editable ? "w-24" : "w-20",
          render: (row) => (
            <>
              <RowAction label="Open row" onClick={() => onOpen(row)}>
                <PanelRightOpen aria-hidden="true" />
              </RowAction>
              {editable && (
                <RowAction label="Delete row" destructive onClick={() => onDelete(row)}>
                  <Trash2 aria-hidden="true" />
                </RowAction>
              )}
            </>
          ),
        }}
      />
    </GridContext>
  );
}
