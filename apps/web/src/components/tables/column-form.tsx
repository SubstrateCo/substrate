import { recordTypes } from "@substrate/contracts/records";
import {
  columnFormSchema,
  columnFormValues,
  toColumnInput,
} from "@substrate/contracts/tables/forms";
import {
  columnDefinition,
  columnTypes,
  referenceableTypes,
  type ReferenceableType,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";

const labels = {
  text: "Text",
  number: "Number",
  actor: "People",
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
  error,
  onSave,
  onClose,
}: {
  column?: TableColumn;
  pending: boolean;
  /** The save error; the form shows its own validation errors on each field. */
  error: Error | null;
  onSave: (column: TableColumn) => Promise<void>;
  onClose: () => void;
}) {
  const apps = useOrganizationApps();
  const savedTypes: readonly ReferenceableType[] = column?.type === "record" ? column.types : [];
  // A type whose app is off stays listed while the column already allows it.
  const typeChoices = referenceableTypes.filter(
    (type) => apps.entityEnabled(type) || savedTypes.includes(type),
  );
  const [newId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: columnFormValues(column, newId),
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: columnFormSchema },
    onSubmit: async ({ value }) => {
      const savedOptions =
        column?.type === "select" || column?.type === "multi_select" ? column.options : [];
      try {
        await onSave(columnDefinition.parse(toColumnInput(value, savedOptions)));
        onClose();
      } catch {
        /* Keep the draft and show the save error. */
      }
    },
  });
  return (
    <FormDialog
      title={column ? "Edit column" : "Add column"}
      description="All columns are optional. Rows do not require a name or title."
      saveLabel="Save column"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <div className="grid gap-4">
        <form.Field name="name">
          {(field) => (
            <FormTextField field={field} id="column-name" label="Column name" maxLength={100} />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <div className="grid gap-2">
              <Label htmlFor="column-type">Type</Label>
              <NativeSelect
                id="column-type"
                value={field.state.value}
                disabled={!!column}
                onChange={(event) => {
                  const chosen = columnTypes.find((type) => type === event.target.value);
                  if (chosen) field.handleChange(chosen);
                }}
              >
                {columnTypes.map((type) => (
                  <NativeSelectOption key={type} value={type}>
                    {labels[type]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldError errors={field.state.meta.errors} />
            </div>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => [state.values.type, state.values.format] as const}>
          {([type, format]) => (
            <>
              {type === "number" && (
                <>
                  <form.Field name="format">
                    {(field) => (
                      <div className="grid gap-2">
                        <Label htmlFor="number-format">Number format</Label>
                        <NativeSelect
                          id="number-format"
                          value={field.state.value}
                          onChange={(event) => {
                            const next = event.target.value;
                            if (next === "number" || next === "currency" || next === "percent")
                              field.handleChange(next);
                          }}
                        >
                          <NativeSelectOption value="number">Number</NativeSelectOption>
                          <NativeSelectOption value="currency">Currency</NativeSelectOption>
                          <NativeSelectOption value="percent">Percentage</NativeSelectOption>
                        </NativeSelect>
                      </div>
                    )}
                  </form.Field>
                  {format === "currency" && (
                    <form.Field name="currency">
                      {(field) => (
                        <div className="grid gap-2">
                          <Label htmlFor="currency">Currency code</Label>
                          <Input
                            id="currency"
                            value={field.state.value}
                            onChange={(event) =>
                              field.handleChange(event.target.value.toUpperCase())
                            }
                            maxLength={3}
                            aria-invalid={!field.state.meta.isValid}
                          />
                          <FieldError errors={field.state.meta.errors} />
                        </div>
                      )}
                    </form.Field>
                  )}
                  <form.Field name="decimals">
                    {(field) => (
                      <div className="grid gap-2">
                        <Label htmlFor="decimals">Displayed decimal places</Label>
                        <Input
                          id="decimals"
                          type="number"
                          min={0}
                          max={10}
                          value={field.state.value}
                          onChange={(event) => field.handleChange(Number(event.target.value))}
                          aria-invalid={!field.state.meta.isValid}
                        />
                        <FieldError errors={field.state.meta.errors} />
                      </div>
                    )}
                  </form.Field>
                  <p className="text-sm text-muted-foreground">
                    Formatting does not round stored values. Percentages store fractions: 0.25
                    displays as 25%.
                  </p>
                </>
              )}
              {type === "actor" && (
                <form.Field name="multiple">
                  {(field) => (
                    <Label>
                      <Checkbox
                        checked={field.state.value}
                        disabled={column?.type === "actor" && column.multiple}
                        onCheckedChange={(value) => field.handleChange(value === true)}
                      />
                      Allow multiple people
                    </Label>
                  )}
                </form.Field>
              )}
              {type === "record" && (
                <>
                  <form.Field name="types">
                    {(field) => (
                      <div role="group" aria-label="Record types" className="grid gap-3">
                        <p className="text-sm font-medium">Record types</p>
                        {typeChoices.map((option) => (
                          <Label key={option}>
                            <Checkbox
                              checked={field.state.value.includes(option)}
                              onCheckedChange={(checked) =>
                                field.handleChange(
                                  checked
                                    ? [...field.state.value, option]
                                    : field.state.value.filter((item) => item !== option),
                                )
                              }
                            />
                            {recordTypes[option].plural}
                          </Label>
                        ))}
                        <FieldError errors={field.state.meta.errors} />
                      </div>
                    )}
                  </form.Field>
                  <form.Field name="multiple">
                    {(field) => (
                      <Label>
                        <Checkbox
                          checked={field.state.value}
                          disabled={column?.type === "record" && column.multiple}
                          onCheckedChange={(value) => field.handleChange(value === true)}
                        />
                        Allow multiple records
                      </Label>
                    )}
                  </form.Field>
                  <p className="text-sm text-muted-foreground">
                    A cell shows only the records each reader can open. Referencing a record does
                    not share it.
                  </p>
                </>
              )}
              {type === "text" && (
                <form.Field name="multiline">
                  {(field) => (
                    <Label>
                      <Checkbox
                        checked={field.state.value}
                        onCheckedChange={(value) => field.handleChange(value === true)}
                      />
                      Multiline text
                    </Label>
                  )}
                </form.Field>
              )}
              {(type === "select" || type === "multi_select") && (
                <form.Field name="optionsText">
                  {(field) => (
                    <div className="grid gap-2">
                      <Label htmlFor="column-options">Options, one per line</Label>
                      <Textarea
                        id="column-options"
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        aria-invalid={!field.state.meta.isValid}
                      />
                      <FieldError errors={field.state.meta.errors} />
                      <p className="text-sm text-muted-foreground">
                        Keep existing options. Rename them in place or add new lines.
                      </p>
                    </div>
                  )}
                </form.Field>
              )}
            </>
          )}
        </form.Subscribe>
      </div>
    </FormDialog>
  );
}
