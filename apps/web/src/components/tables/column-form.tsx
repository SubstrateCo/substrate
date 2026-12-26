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

import { LookupFieldPicker } from "./lookup-field-picker";
import type { listTables } from "@/api/tables/requests";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { LabeledField } from "@/components/forms/labeled-field";
import { SelectField } from "@/components/forms/select-field";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { z } from "zod";

const columnDetailsFormSchema = z.intersection(
  columnFormSchema,
  z.object({
    description: z.string().max(2000),
    inverseName: z.string().max(100),
  }),
);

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
  lookup: "Lookup",
};

const numberFormatOptions: { value: "number" | "currency" | "percent"; label: string }[] = [
  { value: "number", label: "Number" },
  { value: "currency", label: "Currency" },
  { value: "percent", label: "Percentage" },
];

export function ColumnForm({
  column,
  columns = [],
  tables = [],
  pending,
  error,
  onSave,
  onClose,
}: {
  column?: TableColumn;
  columns?: TableColumn[];
  tables?: Awaited<ReturnType<typeof listTables>>;
  pending: boolean;
  error: Error | null;
  onSave: (column: TableColumn) => Promise<void>;
  onClose: () => void;
}) {
  const apps = useOrganizationApps();
  const savedTypes: readonly (ReferenceableType | "actor")[] =
    column?.type === "record" ? column.types : [];
  const typeChoices = referenceableTypes.filter(
    (type) => apps.entityEnabled(type) || savedTypes.includes(type),
  );
  const [newId] = useState(() => crypto.randomUUID());
  const [lookupValid, setLookupValid] = useState(column?.type !== "lookup");
  const initialValues = columnFormValues(column, newId);
  const defaultValues: ReturnType<typeof columnFormValues> & {
    description: string;
    inverseName: string;
  } = {
    ...initialValues,
    description: column?.description ?? "",
    inverseName: column?.type === "record" ? (column.inverseName ?? "") : "",
    targetTableId: initialValues.targetTableId ?? "",
    referenceFieldId: initialValues.referenceFieldId ?? "",
    targetFieldId: initialValues.targetFieldId ?? "",
  };
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: columnDetailsFormSchema },
    onSubmit: async ({ value }) => {
      if (!lookupValid) return;
      const savedOptions =
        column?.type === "select" || column?.type === "multi_select" ? column.options : [];
      try {
        const input = toColumnInput(value, savedOptions);
        if (value.description) input.description = value.description;
        if (input.type === "record" && value.inverseName) input.inverseName = value.inverseName;
        await onSave(columnDefinition.parse(input));
        onClose();
      } catch {}
    },
  });
  const sources = columns.filter(
    (item): item is Extract<TableColumn, { type: "record" }> =>
      item.type === "record" && !item.retired && item.id !== column?.id,
  );
  return (
    <FormDialog
      title={column ? "Edit column" : "New column"}
      saveLabel={column ? "Save" : "Create column"}
      pending={pending}
      disabled={!lookupValid}
      error={error}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <div className="grid min-w-0 gap-4">
        <form.Field name="name">
          {(field) => (
            <FormTextField field={field} id="column-name" label="Column name" maxLength={100} />
          )}
        </form.Field>
        <form.Field name="description">
          {(field) => (
            <FormTextField
              field={field}
              id="column-description"
              label="Description"
              multiline
              maxLength={2000}
            />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <SelectField
              label="Type"
              value={field.state.value}
              disabled={Boolean(column)}
              onChange={(value) => {
                setLookupValid(value !== "lookup");
                field.handleChange(value);
              }}
              errors={field.state.meta.errors}
              options={columnTypes.map((type) => ({ value: type, label: typeLabels[type] }))}
            />
          )}
        </form.Field>
        <form.Subscribe
          selector={(state) =>
            [
              state.values.type,
              state.values.format,
              state.values.types,
              state.values.referenceFieldId,
            ] as const
          }
        >
          {([type, format, types, referenceFieldId]) => (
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
                              onChange={(event) =>
                                field.handleChange(event.target.value.toUpperCase())
                              }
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
                            onChange={(event) => field.handleChange(Number(event.target.value))}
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
                    <form.Field name="inverseName">
                      {(field) => (
                        <FormTextField
                          field={field}
                          id="column-inverse-name"
                          label="Backlink name"
                          maxLength={100}
                        />
                      )}
                    </form.Field>
                  )}
                  {type === "record" && (
                    <form.Field name="types">
                      {(field) => (
                        <FieldSet>
                          <FieldLegend>Record types</FieldLegend>
                          <div className="grid grid-cols-2 gap-3">
                            {typeChoices.map((option) => (
                              <Field key={option} orientation="horizontal">
                                <Checkbox
                                  id={`column-record-${option}`}
                                  checked={field.state.value.includes(option)}
                                  onCheckedChange={(checked) => {
                                    if (!checked) {
                                      field.handleChange(
                                        field.state.value.filter((item) => item !== option),
                                      );
                                    } else if (option === "table_row") {
                                      field.handleChange([option]);
                                    } else {
                                      field.handleChange([
                                        ...field.state.value.filter((item) => item !== "table_row"),
                                        option,
                                      ]);
                                    }
                                    form.setFieldValue("targetTableId", "");
                                  }}
                                />
                                <FieldContent>
                                  <FieldLabel htmlFor={`column-record-${option}`}>
                                    {recordTypes[option].plural}
                                  </FieldLabel>
                                </FieldContent>
                              </Field>
                            ))}
                          </div>
                          <FieldError errors={field.state.meta.errors} />
                        </FieldSet>
                      )}
                    </form.Field>
                  )}
                  {type === "record" && types.includes("table_row") && (
                    <form.Field name="targetTableId">
                      {(field) => (
                        <SelectField
                          label="Target table"
                          value={field.state.value ?? ""}
                          onChange={field.handleChange}
                          errors={field.state.meta.errors}
                          options={tables.map((table) => ({
                            value: table.entityId,
                            label: table.name,
                          }))}
                        />
                      )}
                    </form.Field>
                  )}
                  <form.Field name="multiple">
                    {(field) => (
                      <Field orientation="horizontal">
                        <Checkbox
                          id="column-multiple"
                          checked={field.state.value}
                          disabled={column?.type === type && column.multiple}
                          onCheckedChange={(value) => field.handleChange(value === true)}
                        />
                        <FieldContent>
                          <FieldLabel htmlFor="column-multiple">
                            {type === "actor" ? "Allow multiple people" : "Allow multiple records"}
                          </FieldLabel>
                        </FieldContent>
                      </Field>
                    )}
                  </form.Field>
                </>
              )}
              {type === "lookup" && (
                <>
                  <form.Field name="referenceFieldId">
                    {(field) => (
                      <SelectField
                        label="Relation field"
                        value={field.state.value ?? ""}
                        onChange={(value) => {
                          field.handleChange(value);
                          form.setFieldValue("targetFieldId", "");
                        }}
                        errors={field.state.meta.errors}
                        options={sources.map((source) => ({
                          value: source.id,
                          label: source.name,
                        }))}
                      />
                    )}
                  </form.Field>
                  <form.Field name="targetFieldId">
                    {(field) => (
                      <LookupFieldPicker
                        source={sources.find((source) => source.id === referenceFieldId)}
                        targetFieldId={field.state.value ?? ""}
                        errors={field.state.meta.errors}
                        onChange={field.handleChange}
                        onValidityChange={setLookupValid}
                      />
                    )}
                  </form.Field>
                </>
              )}
              {type === "text" && (
                <form.Field name="multiline">
                  {(field) => (
                    <Field orientation="horizontal">
                      <Checkbox
                        id="column-multiline"
                        checked={field.state.value}
                        onCheckedChange={(value) => field.handleChange(value === true)}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor="column-multiline">Multiline text</FieldLabel>
                      </FieldContent>
                    </Field>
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
        {column && (
          <form.Field name="retired">
            {(field) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="column-retired"
                  checked={field.state.value === true}
                  onCheckedChange={(value) => field.handleChange(value === true)}
                />
                <FieldContent>
                  <FieldLabel htmlFor="column-retired">Retire column</FieldLabel>
                  <FieldDescription>Keep saved values, but stop new edits.</FieldDescription>
                </FieldContent>
              </Field>
            )}
          </form.Field>
        )}
      </div>
    </FormDialog>
  );
}
