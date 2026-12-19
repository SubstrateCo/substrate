import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useMutation } from "@tanstack/react-query";

import { useId, useState } from "react";

import type { DataRow, TableActor } from "../types";
import { cellText } from "./cell-value";
import { RecordPicker } from "./record-cell";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { LabeledField } from "@/components/forms/labeled-field";
import { OptionSelect } from "@/components/forms/option-select";
import { ActorSelectField } from "@/components/people/actor-select-field";
import { PeoplePicker } from "@/components/people/people-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMinWidth } from "@/hooks/media/use-media-query";

export type SaveCell = (input: {
  rowId: string;
  expectedVersion: number;
  expectedSchemaVersion: number;
  columnId: string;
  value: CellValue | undefined;
}) => Promise<void>;

const emptyableTypes = new Set<TableColumn["type"]>(["date", "datetime", "select", "url"]);

function draftValue(column: TableColumn, value: CellValue | undefined): CellValue | undefined {
  let next = value;
  try {
    if (next !== undefined && column.type === "number") {
      if (next === "") next = undefined;
      else if (String(next).trim() === "") throw new Error("Enter a number.");
      else next = Number(next);
    }
    if (emptyableTypes.has(column.type) && next === "") next = undefined;
    if (next !== undefined) next = validateCellValue(column, next);
  } catch {
    throw new Error(`Enter a valid ${column.type} value.`);
  }
  return next;
}

export function CellEditDialog({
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
  const [draft, setDraft] = useState(() => ({
    value: writtenCellValue(value),
    version: row.version,
    schemaVersion,
  }));
  const save = useMutation({
    mutationFn: (current: typeof draft) =>
      onSave({
        rowId: row.entityId,
        expectedVersion: current.version,
        expectedSchemaVersion: current.schemaVersion,
        columnId: column.id,
        value: draftValue(column, current.value),
      }),
    onSuccess: onClose,
  });
  const stale = row.version !== draft.version || schemaVersion !== draft.schemaVersion;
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
              This row or its schema changed. Your draft has not been saved. Current value:{" "}
              {cellText(column, value, names)}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDraft({ value: writtenCellValue(value), version: row.version, schemaVersion });
                save.reset();
              }}
            >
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
  references: RecordReference[];
  actors: TableActor[];
  onChange: (value: CellValue) => void;
}) {
  const actorFieldId = useId();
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
  if (column.type === "actor") {
    const selected = Array.isArray(value) ? value.map(String) : [];
    if (!column.multiple) {
      return (
        <ActorSelectField
          label={column.name}
          placeholder="Not set"
          value={selected[0] ?? null}
          actors={actors}
          unassigned="Not set"
          searchLabel="Search people"
          onChange={(next) => onChange(next ? [next] : [])}
        />
      );
    }
    const offered = new Set(actors.map((a) => a.entityId));
    const kept = selected.filter((id) => !offered.has(id));
    const people = actors.map((a) => ({
      id: a.entityId,
      name: a.name,
      email: a.email,
      image: a.image,
    }));
    return (
      <Field>
        <FieldLabel htmlFor={actorFieldId}>{column.name}</FieldLabel>
        <PeoplePicker
          id={actorFieldId}
          people={people}
          allowEmail={false}
          placeholder="Search people"
          value={people
            .filter((p) => selected.includes(p.id))
            .map((p) => ({ email: p.email.toLowerCase(), person: p }))}
          onValueChange={(next) => onChange([...kept, ...next.flatMap((r) => r.person?.id ?? [])])}
        />
      </Field>
    );
  }
  if (column.type === "multi_select") {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <div
        role="group"
        aria-label={column.name}
        className="grid max-h-64 gap-3 overflow-y-auto p-1"
      >
        {column.options.length === 0 && (
          <p className="text-sm text-muted-foreground">No available choices.</p>
        )}
        {column.options.map((option) => (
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
  const inputProps = {
    value: date
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
      : String(value ?? ""),
    onChange: ({ target }: { target: { value: string } }) =>
      onChange(local && target.value ? new Date(target.value).toISOString() : target.value),
  };
  let datetimeHint: string | undefined;
  if (column.type === "datetime")
    datetimeHint = local
      ? "Uses your local time zone."
      : "Use an ISO date and time with a time-zone offset.";
  return (
    <LabeledField
      id="cell-value"
      label={column.name}
      description={datetimeHint}
      renderControl={({ id, describedBy }) => {
        if (column.type === "select")
          return (
            <OptionSelect
              trigger={{ id, "aria-describedby": describedBy }}
              value={String(value ?? "")}
              onChange={onChange}
              options={[
                { value: "", label: "Not set" },
                ...column.options.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          );
        if (column.type === "text" && column.multiline)
          return <Textarea id={id} {...inputProps} autoFocus maxLength={10_000} />;
        if (local)
          return (
            <Input
              id={id}
              {...inputProps}
              autoFocus
              type="datetime-local"
              step="0.001"
              aria-describedby={describedBy}
            />
          );
        return (
          <Input
            id={id}
            {...inputProps}
            autoFocus
            type={column.type === "datetime" ? "text" : column.type}
            step={column.type === "number" ? "any" : undefined}
            placeholder={column.type === "datetime" ? "2026-12-02T09:00:00+02:00" : undefined}
            aria-describedby={describedBy}
          />
        );
      }}
    />
  );
}
