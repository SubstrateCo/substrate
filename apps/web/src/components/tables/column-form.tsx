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
import { LabeledField } from "@/components/forms/labeled-field";
import { SelectField } from "@/components/forms/select-field";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";

const typeLabels: Record<TableColumn["type"], string> = {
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

const numberFormatOptions: { value: "number" | "currency" | "percent"; label: string }[] = [
  { value: "number", label: "Number" },
  { value: "currency", label: "Currency" },
  { value: "percent", label: "Percentage" },
];

export function ColumnForm({
  column,
  pending,
  error,
  onSave,
  onClose,
}: {
  column?: TableColumn;
  pending: boolean;
  error: Error | null;
  onSave: (column: TableColumn) => Promise<void>;
  onClose: () => void;
}) {
  const apps = useOrganizationApps();
  const savedTypes: readonly ReferenceableType[] = column?.type === "record" ? column.types : [];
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
      } catch {}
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
            <SelectField
              label="Type"
              value={field.state.value}
              disabled={Boolean(column)}
              onChange={field.handleChange}
              errors={field.state.meta.errors}
              options={columnTypes.map((type) => ({ value: type, label: typeLabels[type] }))}
            />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => [state.values.type, state.values.format] as const}>
          {([type, format]) => (
            <>
              {type === "number" && (
                <>
                  <form.Field name="format">
                    {(field) => (
                      <SelectField
                        label="Number format"
                        value={field.state.value}
                        onChange={field.handleChange}
                        options={numberFormatOptions}
                      />
                    )}
                  </form.Field>
                  {format === "currency" && (
                    <form.Field name="currency">
                      {(field) => (
                        <LabeledField
                          id="currency"
                          label="Currency code"
                          invalid={!field.state.meta.isValid}
                          errors={field.state.meta.errors}
                          renderControl={({ id, invalid, describedBy }) => (
                            <Input
                              id={id}
                              value={field.state.value}
                              onChange={(e) => field.handleChange(e.target.value.toUpperCase())}
                              maxLength={3}
                              aria-invalid={invalid}
                              aria-describedby={describedBy}
                            />
                          )}
                        />
                      )}
                    </form.Field>
                  )}
                  <form.Field name="decimals">
                    {(field) => (
                      <LabeledField
                        id="decimals"
                        label="Displayed decimal places"
                        invalid={!field.state.meta.isValid}
                        errors={field.state.meta.errors}
                        renderControl={({ id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            type="number"
                            min={0}
                            max={10}
                            value={field.state.value}
                            onChange={(e) => field.handleChange(Number(e.target.value))}
                            aria-invalid={invalid}
                            aria-describedby={describedBy}
                          />
                        )}
                      />
                    )}
                  </form.Field>
                  <p className="text-sm text-muted-foreground">
                    Formatting does not round stored values. Percentages store fractions: 0.25
                    displays as 25%.
                  </p>
                </>
              )}
              {(type === "actor" || type === "record") && (
                <>
                  {type === "record" && (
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
                  )}
                  <form.Field name="multiple">
                    {(field) => (
                      <Label>
                        <Checkbox
                          checked={field.state.value}
                          disabled={column?.type === type && column.multiple}
                          onCheckedChange={(value) => field.handleChange(value === true)}
                        />
                        {type === "actor" ? "Allow multiple people" : "Allow multiple records"}
                      </Label>
                    )}
                  </form.Field>
                  {type === "record" && (
                    <p className="text-sm text-muted-foreground">
                      A cell shows only the records each reader can open. Referencing a record does
                      not share it.
                    </p>
                  )}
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
                    <FormTextField
                      field={field}
                      id="column-options"
                      label="Options, one per line"
                      multiline
                      description="Keep existing options. Rename them in place or add new lines."
                    />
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
