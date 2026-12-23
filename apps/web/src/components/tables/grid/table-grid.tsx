import { cellReferences, type TableColumn } from "@substrate/contracts/tables/input";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

import type { DataRow, TableActor } from "../types";
import { CellEditDialog, type SaveCell } from "./cell-editor";
import { actorNames, cellText, notSetText } from "./cell-value";
import { RecordTags } from "./record-cell";
import { AppTable, createAppColumnHelper, type AppTablePagination } from "@/components/data-table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { RowAction } from "@/components/layout/actions/row-actions";
import { DomainLink } from "@/components/links/domain-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "cn";
import { Heading1, PanelRightOpen, Table2, Trash2 } from "lucide-react";
import { toast } from "sonner";

type GridEditing = {
  columns: ReadonlyMap<string, TableColumn>;
  names: ReadonlyMap<string, string>;
  editable: boolean;
  pendingCheckboxes: ReadonlySet<string>;
  onToggleCheckbox: (row: DataRow, column: TableColumn, checked: boolean) => void;
  onEditCell: (rowId: string, columnId: string) => void;
};

const helper = createAppColumnHelper<DataRow>();
const GridContext = createContext<GridEditing | null>(null);

function TypedValueCell({ row, column }: { row: { original: DataRow }; column: { id: string } }) {
  const grid = useContext(GridContext);
  if (!grid) throw new Error("Table cells require a table grid.");
  const definition = grid.columns.get(column.id);
  return definition ? <EditableCell column={definition} row={row.original} grid={grid} /> : null;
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
}) {
  const definitions = useMemo(
    () =>
      helper.columns(
        columns.map((column) =>
          helper.accessor((row) => row.values[column.id], {
            id: column.id,
            header:
              column.id === primaryColumnId
                ? () => <PrimaryHeader name={column.name} />
                : column.name,
            meta: {
              width: "w-56",
              align: column.type === "number" ? "end" : "start",
              controls: true,
            },
            enableSorting: column.type !== "record",
            cell: TypedValueCell,
          }),
        ),
      ),
    [columns, primaryColumnId],
  );
  const byId = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const names = useMemo(() => actorNames(actors), [actors]);
  const [editing, setEditing] = useState<{ rowId: string; columnId: string } | null>(null);
  const [pendingCheckboxes, setPendingCheckboxes] = useState<ReadonlySet<string>>(() => new Set());
  const onEditCell = useCallback(
    (rowId: string, columnId: string) => setEditing({ rowId, columnId }),
    [],
  );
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
    () => ({ columns: byId, names, editable, pendingCheckboxes, onToggleCheckbox, onEditCell }),
    [byId, names, editable, pendingCheckboxes, onToggleCheckbox, onEditCell],
  );
  const editingRow = editing && rows.find((row) => row.entityId === editing.rowId);
  const editingColumn = editing && byId.get(editing.columnId);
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
      {editingRow && editingColumn && editingColumn.type !== "checkbox" && (
        <CellEditDialog
          key={`${editingRow.entityId}:${editingColumn.id}`}
          column={editingColumn}
          row={editingRow}
          actors={actors}
          names={names}
          schemaVersion={schemaVersion}
          onSave={onSave}
          onClose={() => setEditing(null)}
        />
      )}
    </GridContext>
  );
}

function EditableCell({
  column,
  row,
  grid: { names, editable, pendingCheckboxes, onToggleCheckbox, onEditCell },
}: {
  column: TableColumn;
  row: DataRow;
  grid: GridEditing;
}) {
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
  const empty =
    column.type === "text" || column.type === "url"
      ? !Object.hasOwn(row.values, column.id)
      : text === notSetText;
  if (column.type === "url" && value) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <div className="grid min-w-0 flex-1">
          <DomainLink href={text} overflow="truncate">
            {text}
          </DomainLink>
        </div>
        <CopyButton
          label={`Copy ${column.name}`}
          size="icon-sm"
          onCopy={() => navigator.clipboard.writeText(text)}
        />
      </div>
    );
  }
  return (
    <div className={cn("grid max-w-full min-w-0 grid-cols-1", !empty && "w-fit")}>
      <Button
        type="button"
        variant="property"
        size="sm"
        disabled={!editable}
        aria-label={`Edit ${column.name}: ${text}`}
        onClick={() => onEditCell(row.entityId, column.id)}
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
