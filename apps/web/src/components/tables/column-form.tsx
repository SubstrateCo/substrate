import { recordTypes } from "@substrate/contracts/records";
import {
  columnDefinition,
  columnTypes,
  referenceableTypes,
  type ReferenceableType,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useState } from "react";

import { FormDialog } from "@/components/feedback/form-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useOrganizationApps } from "@/components/workspace/organization-apps-context";

const labels = {
  text: "Text",
  number: "Number",
  actor: "People & agents",
  checkbox: "Checkbox",
  date: "Date",
  datetime: "Date and time",
  select: "Select",
  multi_select: "Multi-select",
  url: "URL",
  record: "Records",
};

export function ColumnForm({
  column,
  pending,
  onSave,
  onClose,
}: {
  column?: TableColumn;
  pending: boolean;
  onSave: (column: TableColumn) => Promise<void>;
  onClose: () => void;
}) {
  const [id] = useState(column?.id ?? crypto.randomUUID());
  const [name, setName] = useState(column?.name ?? "");
  const [type, setType] = useState<TableColumn["type"]>(column?.type ?? "text");
  const [format, setFormat] = useState(column?.type === "number" ? column.format : "number");
  const [currency, setCurrency] = useState(
    column?.type === "number" ? (column.currency ?? "USD") : "USD",
  );
  const [decimals, setDecimals] = useState(column?.type === "number" ? column.decimals : 2);
  const [multiple, setMultiple] = useState(
    (column?.type === "actor" || column?.type === "record") && column.multiple,
  );
  const apps = useOrganizationApps();
  const savedTypes: readonly ReferenceableType[] = column?.type === "record" ? column.types : [];
  // A type whose app is off stays listed while the column already allows it.
  const typeChoices = referenceableTypes.filter(
    (type) => apps.entityEnabled(type) || savedTypes.includes(type),
  );
  const [types, setTypes] = useState<ReferenceableType[]>([...savedTypes]);
  const [multiline, setMultiline] = useState(column?.type === "text" && column.multiline);
  const [optionsText, setOptionsText] = useState(
    column?.type === "select" || column?.type === "multi_select"
      ? column.options.map((option) => option.name).join("\n")
      : "",
  );
  const [error, setError] = useState<Error | null>(null);
  return (
    <FormDialog
      title={column ? "Edit column" : "Add column"}
      description="All columns are optional. Rows do not require a name or title."
      saveLabel="Save column"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        const oldOptions =
          column?.type === "select" || column?.type === "multi_select" ? column.options : [];
        function configuration() {
          switch (type) {
            case "number":
              return { format, currency: format === "currency" ? currency : undefined, decimals };
            case "actor":
              return { multiple };
            case "record":
              return { multiple, types };
            case "text":
              return { multiline };
            case "select":
            case "multi_select":
              return {
                options: optionsText
                  .split("\n")
                  .map((name) => name.trim())
                  .filter(Boolean)
                  .map((name, index) => ({
                    id: oldOptions[index]?.id ?? crypto.randomUUID(),
                    name,
                  })),
              };
            case "checkbox":
            case "date":
            case "datetime":
            case "url":
              return {};
          }
        }
        const parsed = columnDefinition.safeParse({ id, name, type, ...configuration() });
        if (!parsed.success) {
          setError(new Error(parsed.error.issues[0]?.message ?? "Check the column settings."));
          return;
        }
        try {
          await onSave(parsed.data);
          onClose();
        } catch (error) {
          setError(error instanceof Error ? error : new Error("Could not save column."));
        }
      }}
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="column-name">Column name</Label>
          <Input
            id="column-name"
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="column-type">Type</Label>
          <NativeSelect
            id="column-type"
            value={type}
            disabled={!!column}
            onChange={(event) => {
              const chosen = columnTypes.find((type) => type === event.target.value);
              if (chosen) setType(chosen);
            }}
          >
            {columnTypes.map((type) => (
              <NativeSelectOption key={type} value={type}>
                {labels[type]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {type === "number" && (
          <>
            <div className="grid gap-2">
              <Label htmlFor="number-format">Number format</Label>
              <NativeSelect
                id="number-format"
                value={format}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next === "number" || next === "currency" || next === "percent")
                    setFormat(next);
                }}
              >
                <NativeSelectOption value="number">Number</NativeSelectOption>
                <NativeSelectOption value="currency">Currency</NativeSelectOption>
                <NativeSelectOption value="percent">Percentage</NativeSelectOption>
              </NativeSelect>
            </div>
            {format === "currency" && (
              <div className="grid gap-2">
                <Label htmlFor="currency">Currency code</Label>
                <Input
                  id="currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                  maxLength={3}
                />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="decimals">Displayed decimal places</Label>
              <Input
                id="decimals"
                type="number"
                min={0}
                max={10}
                value={decimals}
                onChange={(event) => setDecimals(Number(event.target.value))}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Formatting does not round stored values. Percentages store fractions: 0.25 displays as
              25%.
            </p>
          </>
        )}
        {type === "actor" && (
          <Label>
            <Checkbox
              checked={multiple}
              disabled={column?.type === "actor" && column.multiple}
              onCheckedChange={(value) => setMultiple(value === true)}
            />
            Allow multiple people and agents
          </Label>
        )}
        {type === "record" && (
          <>
            <div role="group" aria-label="Record types" className="grid gap-3">
              <p className="text-sm font-medium">Record types</p>
              {typeChoices.map((option) => (
                <Label key={option}>
                  <Checkbox
                    checked={types.includes(option)}
                    onCheckedChange={(checked) =>
                      setTypes(
                        checked ? [...types, option] : types.filter((item) => item !== option),
                      )
                    }
                  />
                  {recordTypes[option].plural}
                </Label>
              ))}
            </div>
            <Label>
              <Checkbox
                checked={multiple}
                disabled={column?.type === "record" && column.multiple}
                onCheckedChange={(value) => setMultiple(value === true)}
              />
              Allow multiple records
            </Label>
            <p className="text-sm text-muted-foreground">
              A cell shows only the records each reader can open. Referencing a record does not
              share it.
            </p>
          </>
        )}
        {type === "text" && (
          <Label>
            <Checkbox
              checked={multiline}
              onCheckedChange={(value) => setMultiline(value === true)}
            />
            Multiline text
          </Label>
        )}
        {(type === "select" || type === "multi_select") && (
          <div className="grid gap-2">
            <Label htmlFor="column-options">Options, one per line</Label>
            <Textarea
              id="column-options"
              value={optionsText}
              onChange={(event) => setOptionsText(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Keep existing options. Rename them in place or add new lines.
            </p>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
