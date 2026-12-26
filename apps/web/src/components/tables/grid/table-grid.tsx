import { cellReferences, type TableColumn } from "@substrate/contracts/tables/input";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

import type { NamedAction } from "../named-behavior";
import type { DataRow, TableActor } from "../types";
import { InlineCellEditor, type SaveCell } from "./cell-editor";
import { actorNames, cellText, notSetText } from "./cell-value";
import { RecordTags } from "./record-cell";
import { RowActionMenu } from "./row-action-menu";
import { AppTable, createAppColumnHelper, type AppTablePagination } from "@/components/data-table";
import type { AppColumnMeta } from "@/components/data-table/table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { RowAction } from "@/components/layout/actions/row-actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { cn } from "cn";
import { Heading1, PanelRightOpen, Table2, Trash2 } from "lucide-react";
import { toast } from "sonner";

type GridEditing = {
  columns: ReadonlyMap<string, TableColumn>;
  primaryColumnId: string | null;
  names: ReadonlyMap<string, string>;
  editable: boolean;
  pendingCheckboxes: ReadonlySet<string>;
  onToggleCheckbox: (row: DataRow, column: TableColumn, checked: boolean) => void;
  onEditCell: (rowId: string, columnId: string) => void;
  editing: { rowId: string; columnId: string } | null;
  actors: TableActor[];
  schemaVersion: number;
  onSave: SaveCell;
  onClose: (direction?: number) => void;
};

const helper = createAppColumnHelper<DataRow>();
const GridContext = createContext<GridEditing | null>(null);

function TypedValueCell({ row, column }: { row: { original: DataRow }; column: { id: string } }) {
  const grid = useContext(GridContext);
  if (!grid) throw new Error("Table cells require a table grid.");
  const definition = grid.columns.get(column.id);
  return definition ? <EditableCell column={definition} row={row.original} grid={grid} /> : null;
}

function ColumnHeader({ column: headerColumn }: { column: { id: string } }) {
  const grid = useContext(GridContext);
  if (!grid) throw new Error("Table headers require a table grid.");
  const column = grid.columns.get(headerColumn.id);
  if (!column) return null;
  const primary = column.id === grid.primaryColumnId;
  const label = (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span className="truncate">{column.name}</span>
      {primary && <Heading1 aria-hidden="true" className="size-3.5 shrink-0" />}
      {primary && <span className="sr-only">(row title)</span>}
    </span>
  );
  if (!column.description && !(column.type === "record" && column.inverseName)) return label;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{label}</TooltipTrigger>
      <TooltipContent>
        <span className="grid gap-1">
          {column.description && <span>{column.description}</span>}
          {column.type === "record" && column.inverseName && (
            <span>Inverse: {column.inverseName}</span>
          )}
        </span>
      </TooltipContent>
    </Tooltip>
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
  widths,
  actions = [],
  onApply,
  ...table
}: {
  actors: TableActor[];
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
  columns: TableColumn[];
  primaryColumnId: string | null;
  rows: DataRow[];
  onOpen: (row: DataRow) => void;
  onDelete: (row: DataRow) => void;
  loading: boolean;
  fetching: boolean;
  error: Error | null;
  onRetry: () => void;
  pagination: AppTablePagination;
  widths?: Readonly<Record<string, AppColumnMeta["width"]>>;
  actions?: NamedAction[];
  onApply?: (row: DataRow, actionId: string) => Promise<void>;
}) {
  const pinActions = useMinWidth("sm");
  const definitions = useMemo(
    () =>
      helper.columns(
        columns.map((column) =>
          helper.accessor((row) => row.values[column.id], {
            id: column.id,
            header: ColumnHeader,
            meta: {
              width: widths?.[column.id] ?? "w-44",
              align: column.type === "number" ? "end" : "start",
              controls: true,
            },
            enableSorting: column.type !== "record" && column.type !== "lookup",
            cell: TypedValueCell,
          }),
        ),
      ),
    [columns, widths],
  );
  const byId = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const names = useMemo(() => actorNames(actors), [actors]);
  const [editing, setEditing] = useState<{ rowId: string; columnId: string } | null>(null);
  const [pendingCheckboxes, setPendingCheckboxes] = useState<ReadonlySet<string>>(() => new Set());
  const editCell = useRef<HTMLTableCellElement | null>(null);
  const onEditCell = useCallback((rowId: string, columnId: string) => {
    editCell.current = document.activeElement?.closest("td") ?? null;
    setEditing({ rowId, columnId });
  }, []);
  const onClose = useCallback((direction?: number) => {
    const cell = editCell.current;
    const table = cell?.closest("table");
    const index = cell && table ? Array.from(table.querySelectorAll("td")).indexOf(cell) : -1;
    setEditing(null);
    requestAnimationFrame(() => {
      const cells = table?.querySelectorAll("td");
      if (!cells || index < 0) return;
      if (direction) {
        for (let next = index + direction; next >= 0 && next < cells.length; next += direction) {
          const button = cells[next]?.querySelector<HTMLButtonElement>(
            "button[data-table-cell]:not(:disabled)",
          );
          if (button) {
            button.focus();
            return;
          }
        }
      }
      cells[index]?.querySelector<HTMLButtonElement>("button[data-table-cell]")?.focus();
    });
  }, []);
  const onToggleCheckbox = useCallback(
    (row: DataRow, column: TableColumn, checked: boolean) => {
      const key = `${row.entityId}:${column.id}`;
      setPendingCheckboxes((prev) => new Set(prev).add(key));
      void (async () => {
        try {
          await onSave({
            rowId: row.entityId,
            expectedVersion: row.version,
            expectedSchemaVersion: schemaVersion,
            columnId: column.id,
            value: checked,
          });
        } catch (err) {
          toast.error(
            err instanceof Error
              ? actionErrorMessage(err, "Your change couldn’t be saved. Try again.")
              : "Your change couldn’t be saved. Try again.",
          );
        } finally {
          setPendingCheckboxes((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
      })();
    },
    [onSave, schemaVersion],
  );
  const gridValue = useMemo<GridEditing>(
    () => ({
      columns: byId,
      primaryColumnId,
      names,
      editable,
      pendingCheckboxes,
      onToggleCheckbox,
      onEditCell,
      editing,
      actors,
      schemaVersion,
      onSave,
      onClose,
    }),
    [
      byId,
      primaryColumnId,
      names,
      editable,
      pendingCheckboxes,
      onToggleCheckbox,
      onEditCell,
      editing,
      actors,
      schemaVersion,
      onSave,
      onClose,
    ],
  );
  let actionWidth: AppColumnMeta["width"] = editable ? "w-24" : "w-20";
  if (editable && actions.length > 0 && onApply) actionWidth = "w-28";
  return (
    <GridContext value={gridValue}>
      <AppTable
        name="table rows"
        columns={definitions}
        data={rows}
        getRowId={(row) => row.entityId}
        {...table}
        empty={{
          icon: Table2,
          title: "No rows to show",
          description: "Add a row or change the filters. Rows do not require a title.",
        }}
        rowActions={{
          pinned: pinActions,
          alwaysVisible: !pinActions,
          label: (row) => `Actions for row ${row.entityId}`,
          width: actionWidth,
          render: (row) => (
            <>
              <RowAction label="Open row" onClick={() => onOpen(row)}>
                <PanelRightOpen aria-hidden="true" />
              </RowAction>
              {editable && actions.length > 0 && onApply && (
                <RowActionMenu row={row} actions={actions} onApply={onApply} />
              )}
              {editable && (
                <RowAction label="Delete row" destructive onClick={() => onDelete(row)}>
                  <Trash2 aria-hidden="true" className="text-destructive" />
                </RowAction>
              )}
            </>
          ),
        }}
      />
    </GridContext>
  );
}

function EditableCell({
  column,
  row,
  grid,
}: {
  column: TableColumn;
  row: DataRow;
  grid: GridEditing;
}) {
  const { names, editable, pendingCheckboxes, onToggleCheckbox, onEditCell } = grid;
  const value = row.values[column.id];
  if (column.type === "checkbox") {
    return (
      <Checkbox
        aria-label={column.name}
        checked={value === true}
        disabled={!editable || pendingCheckboxes.has(`${row.entityId}:${column.id}`)}
        onCheckedChange={(checked) => onToggleCheckbox(row, column, checked === true)}
      />
    );
  }
  const text = cellText(column, value, names);
  if (column.type === "lookup")
    return (
      <span className="block truncate" title={text}>
        {text}
      </span>
    );
  if (editable && grid.editing?.rowId === row.entityId && grid.editing.columnId === column.id)
    return (
      <InlineCellEditor
        key={`${row.entityId}:${column.id}`}
        column={column}
        row={row}
        actors={grid.actors}
        schemaVersion={grid.schemaVersion}
        onSave={grid.onSave}
        onClose={grid.onClose}
      />
    );
  const empty =
    column.type === "text" || column.type === "url"
      ? !Object.hasOwn(row.values, column.id)
      : text === notSetText;
  return (
    <div
      className={cn(
        "-mx-2.5 grid max-w-full min-w-0 grid-cols-1",
        !empty && "w-fit",
        column.type === "number" && "ms-auto tabular-nums",
      )}
    >
      <Button
        type="button"
        variant="property"
        size="sm"
        disabled={!editable}
        data-table-cell
        aria-label={`Edit ${column.name}: ${text}`}
        onClick={(event) => {
          event.currentTarget.focus();
          onEditCell(row.entityId, column.id);
        }}
      >
        {empty && <span aria-hidden="true">{"\u00a0"}</span>}
        {!empty &&
          (column.type === "record" ? (
            <RecordTags references={cellReferences(value)} />
          ) : (
            <span className="truncate">{text}</span>
          ))}
      </Button>
    </div>
  );
}
