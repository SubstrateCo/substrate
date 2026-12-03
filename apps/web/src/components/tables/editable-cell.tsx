import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useState } from "react";

import { cellText } from "./cell-value";
import { RecordPicker, RecordTags } from "./record-cell";
import type { DataRow, TableActor } from "./types";
import { FormDialog } from "@/components/feedback/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { DomainLink } from "@/components/links/domain-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Check, Minus } from "lucide-react";

export type SaveCell = (input: {
  rowId: string;
  expectedVersion: number;
  expectedSchemaVersion: number;
  columnId: string;
  value: CellValue | undefined;
}) => Promise<void>;

export function EditableCell({
  column,
  row,
  actors,
  schemaVersion,
  editable,
  onSave,
}: {
  column: TableColumn;
  row: DataRow;
  actors: TableActor[];
  schemaVersion: number;
  editable: boolean;
  onSave: SaveCell;
}) {
  const value = row.values[column.id];
  const [draft, setDraft] = useState<{
    value: CellValue | undefined;
    version: number;
    schemaVersion: number;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const text = cellText(column, value, actors);
  const hasLink = column.type === "url" && !!value;
  const stale = draft && (row.version !== draft.version || schemaVersion !== draft.schemaVersion);
  const checkboxIcon = value === true ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />;
  return (
    <>
      {hasLink && (
        <DomainLink href={text} className="min-w-0 truncate">
          {text}
        </DomainLink>
      )}
      {(!hasLink || editable) && (
        <Button
          type="button"
          variant="property"
          disabled={!editable}
          className="max-w-full justify-start"
          aria-label={`Edit ${column.name}: ${text}`}
          onClick={() => {
            setDraft({
              value: writtenCellValue(value),
              version: row.version,
              schemaVersion,
            });
            setError(null);
          }}
        >
          {column.type === "checkbox" && checkboxIcon}
          {column.type === "record" ? (
            <RecordTags references={cellReferences(value)} />
          ) : (
            <span className="truncate">{hasLink ? "Edit link" : text}</span>
          )}
        </Button>
      )}
      {draft && (
        <FormDialog
          title={`Edit ${column.name}`}
          description={`${row.title}. Only this cell will change.`}
          saveLabel="Save value"
          pending={pending}
          disabled={!!stale}
          error={error}
          onClose={() => setDraft(null)}
          onSubmit={async () => {
            if (stale) return;
            let next = draft.value;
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
              setError(new Error(`Enter a valid ${column.type} value.`));
              return;
            }
            setPending(true);
            try {
              await onSave({
                rowId: row.entityId,
                expectedVersion: draft.version,
                expectedSchemaVersion: draft.schemaVersion,
                columnId: column.id,
                value: next,
              });
              setDraft(null);
            } catch (error) {
              setError(error instanceof Error ? error : new Error("Could not save this value."));
            } finally {
              setPending(false);
            }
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
                    setError(null);
                  }}
                >
                  Discard draft and load latest
                </Button>
              </div>
            )}
          </div>
        </FormDialog>
      )}
    </>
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
        <Checkbox
          checked={value === undefined ? "indeterminate" : value === true}
          onCheckedChange={(value) => onChange(value === true)}
        />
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
  if (column.type === "actor" || column.type === "multi_select") {
    const options =
      column.type === "actor"
        ? actors.map((actor) => ({
            id: actor.entityId,
            name: `${actor.name}${actor.type === "agent" ? " (Agent)" : ""}`,
          }))
        : column.options;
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
                let next = chosen.filter((id) => id !== option.id);
                if (checked)
                  next =
                    column.type === "actor" && !column.multiple
                      ? [option.id]
                      : [...chosen, option.id];
                onChange(next);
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
