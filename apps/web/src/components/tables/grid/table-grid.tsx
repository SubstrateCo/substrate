import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useMutation } from "@tanstack/react-query";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

import type { DataRow, TableActor } from "../types";
import { ActorCellEditor } from "./actor-cell-editor";
import { actorNames, cellText, notSetText } from "./cell-value";
import { RecordPicker, RecordTags } from "./record-cell";
import { AppTable, createAppColumnHelper, type AppTablePagination } from "@/components/data-table";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction } from "@/components/layout/actions/row-actions";
import { DomainLink } from "@/components/links/domain-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { cn } from "cn";
import { Heading1, PanelRightOpen, Table2, Trash2 } from "lucide-react";
import { toast } from "sonner";

const helper = createAppColumnHelper<DataRow>();
type GridEditing = {
  columns: ReadonlyMap<string, TableColumn>;
  names: ReadonlyMap<string, string>;
  editable: boolean;
  pendingCheckboxes: ReadonlySet<string>;
  onToggleCheckbox: (row: DataRow, column: TableColumn, checked: boolean) => void;
  onEditCell: (rowId: string, columnId: string) => void;
};
const GridContext = createContext<GridEditing | null>(null);
function TypedValueCell({ row, column }: { row: { original: DataRow }; column: { id: string } }) {
  const grid = useContext(GridContext);
  if (!grid) throw new Error("Table cells require a table grid.");
  const definition = grid.columns.get(column.id);
  if (!definition) return null;
  return <EditableCell column={definition} row={row.original} grid={grid} />;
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
  ...table
}: {
  actors: TableActor[];
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
  columns: TableColumn[];
  /** The column whose cells title the rows; its header is marked. */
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
    () => gridColumns(columns, primaryColumnId),
    [columns, primaryColumnId],
  );
  const byId = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const names = useMemo(() => actorNames(actors), [actors]);
  const [editing, setEditing] = useState<{ rowId: string; columnId: string } | null>(null);
  const [pendingCheckboxes, setPendingCheckboxes] = useState<ReadonlySet<string>>(() => new Set());

  const onEditCell = useCallback((rowId: string, columnId: string) => {
    setEditing({ rowId, columnId });
  }, []);

  const onToggleCheckbox = useCallback(
    (row: DataRow, column: TableColumn, checked: boolean) => {
      const key = `${row.entityId}:${column.id}`;
      setPendingCheckboxes((previous) => {
        const next = new Set(previous);
        next.add(key);
        return next;
      });
      void (async () => {
        try {
          await onSave({
            rowId: row.entityId,
            expectedVersion: row.version,
            expectedSchemaVersion: schemaVersion,
            columnId: column.id,
            value: checked,
          });
        } catch (error) {
          toast.error(
            error instanceof Error
              ? actionErrorMessage(error, "Your change couldn’t be saved. Try again.")
              : "Your change couldn’t be saved. Try again.",
          );
        } finally {
          setPendingCheckboxes((previous) => {
            if (!previous.has(key)) return previous;
            const next = new Set(previous);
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
      names,
      editable,
      pendingCheckboxes,
      onToggleCheckbox,
      onEditCell,
    }),
    [byId, names, editable, pendingCheckboxes, onToggleCheckbox, onEditCell],
  );

  const editingRow = editing ? rows.find((row) => row.entityId === editing.rowId) : undefined;
  const editingColumn = editing ? byId.get(editing.columnId) : undefined;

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

type SaveCell = (input: {
  rowId: string;
  expectedVersion: number;
  expectedSchemaVersion: number;
  columnId: string;
  value: CellValue | undefined;
}) => Promise<void>;

type CellDraft = { value: CellValue | undefined; version: number; schemaVersion: number };

/**
 * The value a draft saves. It is outside the cell because a `throw` inside `try` stops the React
 * Compiler from memoising the component, and a page renders one cell per row and column.
 */
function draftValue(column: TableColumn, value: CellValue | undefined): CellValue | undefined {
  let next = value;
  try {
    if (next !== undefined && column.type === "number") {
      if (next === "") next = undefined;
      else if (String(next).trim() === "") throw new Error("Enter a number.");
      else next = Number(next);
    }
    if (
      (column.type === "date" ||
        column.type === "datetime" ||
        column.type === "select" ||
        column.type === "url") &&
      next === ""
    )
      next = undefined;
    if (next !== undefined) next = validateCellValue(column, next);
  } catch {
    throw new Error(`Enter a valid ${column.type} value.`);
  }
  return next;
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
    const pending = pendingCheckboxes.has(`${row.entityId}:${column.id}`);
    return (
      <Checkbox
        aria-label={column.name}
        checked={value === true}
        disabled={!editable || pending}
        onCheckedChange={(checked) => onToggleCheckbox(row, column, checked === true)}
      />
    );
  }
  const text = cellText(column, value, names);
  const empty =
    column.type === "text" || column.type === "url"
      ? !Object.hasOwn(row.values, column.id)
      : text === notSetText;
  const hasLink = column.type === "url" && !!value;
  return (
    <div className={hasLink ? "flex min-w-0 items-center gap-2" : "contents"}>
      {hasLink && (
        <div className="grid min-w-0 flex-1">
          <DomainLink href={text} overflow="truncate">
            {text}
          </DomainLink>
        </div>
      )}
      {hasLink && (
        <CopyButton
          label={`Copy ${column.name}`}
          size="icon-sm"
          onCopy={() => navigator.clipboard.writeText(text)}
        />
      )}
      {!hasLink && (
        // A blank cell is a whole-width target that shows on hover and focus.
        <div className={cn("grid max-w-full min-w-0 grid-cols-1", !empty && "w-fit")}>
          <Button
            type="button"
            variant="property"
            disabled={!editable}
            aria-label={`Edit ${column.name}: ${text}`}
            onClick={() => onEditCell(row.entityId, column.id)}
          >
            {/* A blank line keeps an empty cell as tall as a filled one. */}
            {empty && <span aria-hidden="true">{" "}</span>}
            {!empty &&
              (column.type === "record" ? (
                <RecordTags references={cellReferences(value)} />
              ) : (
                <span className="truncate">{text}</span>
              ))}
          </Button>
        </div>
      )}
    </div>
  );
}

function CellEditDialog({
  column,
  row,
  actors,
  names,
  schemaVersion,
  onSave,
  onClose,
}: {
  column: Exclude<TableColumn, { type: "checkbox" }>;
  row: DataRow;
  actors: TableActor[];
  names: ReadonlyMap<string, string>;
  schemaVersion: number;
  onSave: SaveCell;
  onClose: () => void;
}) {
  const value = row.values[column.id];
  const [draft, setDraft] = useState<CellDraft>(() => ({
    value: writtenCellValue(value),
    version: row.version,
    schemaVersion,
  }));
  const save = useMutation({
    mutationFn: async (current: CellDraft) => {
      const next = draftValue(column, current.value);
      await onSave({
        rowId: row.entityId,
        expectedVersion: current.version,
        expectedSchemaVersion: current.schemaVersion,
        columnId: column.id,
        value: next,
      });
    },
    onSuccess: onClose,
  });
  const text = cellText(column, value, names);
  const stale = row.version !== draft.version || schemaVersion !== draft.schemaVersion;
  const loadDraft = () => {
    setDraft({ value: writtenCellValue(value), version: row.version, schemaVersion });
    save.reset();
  };
  return (
    <FormDialog
      title={`Edit ${column.name}`}
      description={`${row.title}. Only this cell will change.`}
      saveLabel="Save value"
      pending={save.isPending}
      disabled={stale}
      error={save.error}
      onClose={onClose}
      onSubmit={() => {
        if (!stale) save.mutate(draft);
      }}
    >
      <div className="grid gap-4">
        <CellEditor
          column={column}
          value={draft.value}
          references={cellReferences(value)}
          actors={actors}
          onChange={(nextValue) => setDraft({ ...draft, value: nextValue })}
        />
        {column.type === "number" && (
          <p className="text-sm text-muted-foreground">
            {column.format === "percent" ? "Enter the raw fraction: 0.25 means 25%. " : ""}The
            editor preserves the full stored precision.
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDraft({ ...draft, value: undefined })}
        >
          Clear value
        </Button>
        {stale && (
          <div className="grid gap-2">
            <p role="alert" className="text-sm text-muted-foreground">
              This row or its schema changed. Your draft has not been saved. Current value: {text}
            </p>
            <Button type="button" variant="outline" onClick={loadDraft}>
              Discard draft and load latest
            </Button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

function CellEditor({
  column,
  value,
  references,
  actors,
  onChange,
}: {
  column: Exclude<TableColumn, { type: "checkbox" }>;
  value: CellValue | undefined;
  /** A record cell's saved references, which label the IDs it already holds. */
  references: RecordReference[];
  actors: TableActor[];
  onChange: (value: CellValue) => void;
}) {
  const mobile = !useMinWidth("md");
  if (column.type === "record")
    return (
      <RecordPicker
        column={column}
        value={Array.isArray(value) ? value : []}
        current={references}
        onChange={onChange}
      />
    );
  if (column.type === "date")
    return <DateField label={column.name} value={String(value ?? "")} onChange={onChange} />;
  if (column.type === "actor")
    return (
      <ActorCellEditor
        column={column}
        value={Array.isArray(value) ? value.map(String) : []}
        actors={actors}
        onChange={onChange}
      />
    );
  if (column.type === "multi_select") {
    const options = column.options;
    const chosen = Array.isArray(value) ? value : [];
    return (
      <div role="group" aria-label={column.name} className="grid max-h-64 gap-3 overflow-y-auto">
        {options.length === 0 && (
          <p className="text-sm text-muted-foreground">No available choices.</p>
        )}
        {options.map((option) => (
          <Label key={option.id}>
            <Checkbox
              checked={chosen.includes(option.id)}
              onCheckedChange={(checked) => {
                const next = chosen.filter((id) => id !== option.id);
                onChange(checked ? [...next, option.id] : next);
              }}
            />
            {option.name}
          </Label>
        ))}
      </div>
    );
  }
  const local = column.type === "datetime" && mobile;
  const date = local && value ? new Date(String(value)) : undefined;
  const input = {
    id: "cell-value",
    value: date
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
      : String(value ?? ""),
    onChange: ({ target }: { target: { value: string } }) =>
      onChange(local && target.value ? new Date(target.value).toISOString() : target.value),
  };
  let control;
  if (column.type === "select")
    control = (
      <OptionSelect
        trigger={{ id: input.id }}
        value={String(value ?? "")}
        onChange={onChange}
        options={[
          { value: "", label: "Not set" },
          ...column.options.map((option) => ({ value: option.id, label: option.name })),
        ]}
      />
    );
  else if (column.type === "text" && column.multiline)
    control = <Textarea {...input} autoFocus maxLength={10_000} />;
  else if (local) control = <Input {...input} autoFocus type="datetime-local" step="0.001" />;
  else
    control = (
      <Input
        {...input}
        autoFocus
        type={column.type === "datetime" ? "text" : column.type}
        step={column.type === "number" ? "any" : undefined}
        placeholder={column.type === "datetime" ? "2026-12-02T09:00:00+02:00" : undefined}
      />
    );
  return (
    <div className="grid gap-2">
      <Label htmlFor={input.id}>{column.name}</Label>
      {control}
      {column.type === "datetime" && (
        <p className="text-sm text-muted-foreground">
          {local
            ? "Uses your local time zone."
            : "Use an ISO date and time with a time-zone offset."}
        </p>
      )}
    </div>
  );
}
