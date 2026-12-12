import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useMutation } from "@tanstack/react-query";

import { createContext, useContext, useMemo, useState } from "react";

import type { DataRow, TableActor } from "../types";
import { ActorCellEditor } from "./actor-cell-editor";
import { actorNames, cellText, notSetText } from "./cell-value";
import { RecordPicker, RecordTags } from "./record-cell";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { RowAction } from "@/components/layout/actions/row-actions";
import { DomainLink } from "@/components/links/domain-link";
import { AppTable, createAppColumnHelper, type AppTablePagination } from "@/components/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Heading1, PanelRightOpen, Table2, Trash2 } from "lucide-react";
import { toast } from "sonner";

const helper = createAppColumnHelper<DataRow>();
type GridEditing = {
  columns: ReadonlyMap<string, TableColumn>;
  names: ReadonlyMap<string, string>;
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
  const definition = grid.columns.get(column.id);
  if (!definition) return null;
  return (
    <EditableCell
      column={definition}
      row={row.original}
      actors={grid.actors}
      names={grid.names}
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
  const byId = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const names = useMemo(() => actorNames(actors), [actors]);
  return (
    <GridContext value={{ columns: byId, names, actors, schemaVersion, editable, onSave }}>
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

export type SaveCell = (input: {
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
  actors,
  names,
  schemaVersion,
  editable,
  onSave,
}: {
  column: TableColumn;
  row: DataRow;
  actors: TableActor[];
  names: ReadonlyMap<string, string>;
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
}) {
  const value = row.values[column.id];
  const [draft, setDraft] = useState<CellDraft | null>(null);
  const save = useMutation({
    mutationFn: async (draft: CellDraft) => {
      const next = draftValue(column, draft.value);
      await onSave({
        rowId: row.entityId,
        expectedVersion: draft.version,
        expectedSchemaVersion: draft.schemaVersion,
        columnId: column.id,
        value: next,
      });
    },
    onSuccess: () => setDraft(null),
  });
  const text = cellText(column, value, names);
  const empty =
    column.type === "text" || column.type === "url"
      ? !Object.hasOwn(row.values, column.id)
      : text === notSetText;
  const hasLink = column.type === "url" && !!value;
  const stale = draft && (row.version !== draft.version || schemaVersion !== draft.schemaVersion);
  if (column.type === "checkbox")
    return (
      <Checkbox
        aria-label={column.name}
        checked={value === true}
        disabled={!editable || save.isPending}
        onCheckedChange={(checked) =>
          save.mutate(
            { value: checked === true, version: row.version, schemaVersion },
            {
              onError: (error) =>
                toast.error(actionErrorMessage(error, "Your change couldn’t be saved. Try again.")),
            },
          )
        }
      />
    );
  return (
    <div className={hasLink ? "flex min-w-0 items-center gap-2" : "contents"}>
      {hasLink && (
        <DomainLink href={text} className="min-w-0 flex-1 truncate">
          {text}
        </DomainLink>
      )}
      {hasLink && (
        <CopyButton
          label={`Copy ${column.name}`}
          size="icon-sm"
          onCopy={() => navigator.clipboard.writeText(text)}
        />
      )}
      {!hasLink && (
        <Button
          type="button"
          variant="property"
          disabled={!editable}
          // A blank cell is a whole-width target that shows on hover and focus.
          className={empty ? "w-full" : "max-w-full justify-start"}
          aria-label={`Edit ${column.name}: ${text}`}
          onClick={() => {
            setDraft({
              value: writtenCellValue(value),
              version: row.version,
              schemaVersion,
            });
            save.reset();
          }}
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
      )}
      {draft && (
        <FormDialog
          title={`Edit ${column.name}`}
          description={`${row.title}. Only this cell will change.`}
          saveLabel="Save value"
          pending={save.isPending}
          disabled={!!stale}
          error={save.error}
          onClose={() => setDraft(null)}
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
              onChange={(value) => setDraft({ ...draft, value })}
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
                  This row or its schema changed. Your draft has not been saved. Current value:{" "}
                  {text}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDraft({
                      value: writtenCellValue(value),
                      version: row.version,
                      schemaVersion,
                    });
                    save.reset();
                  }}
                >
                  Discard draft and load latest
                </Button>
              </div>
            )}
          </div>
        </FormDialog>
      )}
    </div>
  );
}

function CellEditor({
  column,
  value,
  references,
  actors,
  onChange,
}: {
  column: TableColumn;
  value: CellValue | undefined;
  /** A record cell's saved references, which label the IDs it already holds. */
  references: RecordReference[];
  actors: TableActor[];
  onChange: (value: CellValue) => void;
}) {
  const mobile = useMediaQuery("(max-width: 767px)");
  if (column.type === "record")
    return (
      <RecordPicker
        column={column}
        value={Array.isArray(value) ? value : []}
        current={references}
        onChange={onChange}
      />
    );
  if (column.type === "checkbox")
    return (
      <Label>
        <Checkbox checked={value === true} onCheckedChange={(value) => onChange(value === true)} />
        {column.name}
      </Label>
    );
  if (column.type === "date")
    return <DateField label={column.name} value={String(value ?? "")} onChange={onChange} />;
  if (column.type === "datetime" && mobile) {
    const date = value ? new Date(String(value)) : undefined;
    const local = date
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
      : "";
    return (
      <div className="grid gap-2">
        <Label htmlFor="cell-value">{column.name}</Label>
        <Input
          id="cell-value"
          autoFocus
          type="datetime-local"
          step="0.001"
          value={local}
          onChange={(event) =>
            onChange(event.target.value ? new Date(event.target.value).toISOString() : "")
          }
        />
        <p className="text-sm text-muted-foreground">Uses your local time zone.</p>
      </div>
    );
  }
  if (column.type === "select")
    return (
      <div className="grid gap-2">
        <Label htmlFor="cell-value">{column.name}</Label>
        <NativeSelect
          id="cell-value"
          value={String(value ?? "")}
          onChange={(event) => onChange(event.target.value)}
        >
          <NativeSelectOption value="">Not set</NativeSelectOption>
          {column.options.map((option) => (
            <NativeSelectOption key={option.id} value={option.id}>
              {option.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    );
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
  let inputType = "text";
  if (column.type === "number") inputType = "number";
  if (column.type === "url") inputType = "url";
  return (
    <div className="grid gap-2">
      <Label htmlFor="cell-value">{column.name}</Label>
      {column.type === "text" && column.multiline ? (
        <Textarea
          id="cell-value"
          autoFocus
          value={String(value ?? "")}
          maxLength={10_000}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          id="cell-value"
          autoFocus
          type={inputType}
          step={column.type === "number" ? "any" : undefined}
          placeholder={column.type === "datetime" ? "2026-12-02T09:00:00+02:00" : undefined}
          value={String(value ?? "")}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {column.type === "datetime" && (
        <p className="text-sm text-muted-foreground">
          Use an ISO date and time with a time-zone offset.
        </p>
      )}
    </div>
  );
}
