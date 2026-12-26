import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useMutation } from "@tanstack/react-query";

import { useId, useRef, useState } from "react";

import type { DataRow, TableActor } from "../types";
import { RecordPicker } from "./record-cell";
import { IconAction } from "@/components/feedback/actions/icon-action";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { Check, X } from "lucide-react";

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

export function InlineCellEditor({
  column,
  row,
  actors,
  schemaVersion,
  onSave,
  onClose,
}: {
  column: Exclude<TableColumn, { type: "checkbox" | "lookup" }>;
  row: DataRow;
  actors: TableActor[];
  schemaVersion: number;
  onSave: SaveCell;
  onClose: (direction?: number) => void;
}) {
  const [draft, setDraft] = useState(() => ({
    value: writtenCellValue(row.values[column.id]),
    version: row.version,
    schemaVersion,
  }));
  const direction = useRef<number>(undefined);
  const stale = row.version !== draft.version || schemaVersion !== draft.schemaVersion;
  const save = useMutation({
    mutationFn: () =>
      onSave({
        rowId: row.entityId,
        expectedVersion: draft.version,
        expectedSchemaVersion: draft.schemaVersion,
        columnId: column.id,
        value: draftValue(column, draft.value),
      }),
    onSuccess: () => onClose(direction.current),
  });
  const complex =
    column.type === "record" ||
    column.type === "actor" ||
    column.type === "multi_select" ||
    column.type === "select" ||
    column.type === "date" ||
    column.type === "datetime" ||
    (column.type === "text" && column.multiline);
  const form = (
    <form
      aria-label={`Edit ${column.name}`}
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!stale && !save.isPending) save.mutate();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!save.isPending) onClose();
        }
        if (event.key === "Tab" && !complex) {
          event.preventDefault();
          if (stale || save.isPending) return;
          direction.current = event.shiftKey ? -1 : 1;
          save.mutate();
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          if (!stale && !save.isPending) save.mutate();
        }
      }}
    >
      <div className={complex ? "min-w-0" : "flex min-w-0 items-center gap-1"}>
        <fieldset disabled={save.isPending} className="min-w-0 flex-1">
          {complex ? (
            <CellEditor
              column={column}
              value={draft.value}
              references={cellReferences(row.values[column.id])}
              actors={actors}
              onChange={(value) => setDraft({ ...draft, value })}
            />
          ) : (
            <Input
              aria-label={column.name}
              value={String(draft.value ?? "")}
              autoFocus
              type={column.type}
              step={column.type === "number" ? "any" : undefined}
              onChange={(event) => setDraft({ ...draft, value: event.target.value })}
            />
          )}
        </fieldset>
        {!complex && (
          <>
            <IconAction
              type="submit"
              label="Save value"
              size="icon-xs"
              disabled={stale || save.isPending}
            >
              <Check aria-hidden="true" />
            </IconAction>
            <IconAction
              type="button"
              label="Cancel edit"
              size="icon-xs"
              disabled={save.isPending}
              onClick={() => onClose()}
            >
              <X aria-hidden="true" />
            </IconAction>
          </>
        )}
      </div>
      {save.error && (
        <p role="alert" className="text-sm whitespace-normal text-destructive">
          {save.error.message}
        </p>
      )}
      {stale && (
        <div className="grid min-w-0 gap-2 whitespace-normal">
          <p role="alert" className="text-sm text-muted-foreground">
            This row changed. Your draft has not been saved.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setDraft({
                value: writtenCellValue(row.values[column.id]),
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
      {complex && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={stale || save.isPending}>
            Save value
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={save.isPending}
            onClick={() => onClose()}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={save.isPending}
            onClick={() => setDraft({ ...draft, value: undefined })}
          >
            Clear
          </Button>
        </div>
      )}
    </form>
  );
  if (!complex) return form;
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="property" size="sm" aria-label={`Editing ${column.name}`}>
          <span className="truncate">{column.name}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={16}
        onInteractOutside={(event) => event.preventDefault()}
      >
        {form}
      </PopoverContent>
    </Popover>
  );
}

function CellEditor({
  column,
  value,
  references,
  actors,
  onChange,
}: {
  column: Exclude<TableColumn, { type: "checkbox" | "lookup" }>;
  value: CellValue | undefined;
  references: RecordReference[];
  actors: TableActor[];
  onChange: (value: CellValue) => void;
}) {
  const actorFieldId = useId();
  const mobile = !useMinWidth("md");
  if (column.type === "record" && !column.types.includes("actor"))
    return (
      <RecordPicker
        column={column}
        value={Array.isArray(value) ? value : []}
        current={references}
        onChange={onChange}
      />
    );
  if (column.type === "date")
    return (
      <DateField label={column.name} value={String(value ?? "")} onChange={onChange} errors={[]} />
    );
  if (column.type === "actor" || (column.type === "record" && column.types.includes("actor"))) {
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
          invalid={false}
          onPendingTextChange={() => {}}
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
