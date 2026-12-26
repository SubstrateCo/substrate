import { numberValueFormats } from "../formatting.ts";
import {
  columnDefinition,
  columnTypes,
  createTable,
  referenceableTypes,
  viewDefinition,
  type TableColumn,
} from "./input.ts";
import { z } from "zod";

export const tableFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a table name.").max(createTable.shape.name.maxLength!),
});

export const viewFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a view name.").max(viewDefinition.shape.name.maxLength!),
});

const columnFormFields = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(columnTypes),
  format: z.enum(numberValueFormats),
  currency: z.string(),
  decimals: z.number(),
  multiple: z.boolean(),
  types: z.array(z.enum([...referenceableTypes, "actor"])),
  targetTableId: z.string().optional(),
  referenceFieldId: z.string().optional(),
  targetFieldId: z.string().optional(),
  retired: z.boolean().optional(),
  multiline: z.boolean(),
  /** Select options, one name per line. */
  optionsText: z.string(),
});
type ColumnFormValues = z.output<typeof columnFormFields>;

export function columnFormValues(column: TableColumn | undefined, id: string): ColumnFormValues {
  return {
    id: column?.id ?? id,
    name: column?.name ?? "",
    type: column?.type ?? "text",
    format: column?.type === "number" ? column.format : "number",
    currency: column?.type === "number" ? (column.currency ?? "USD") : "USD",
    decimals: column?.type === "number" ? column.decimals : 2,
    multiple: (column?.type === "actor" || column?.type === "record") && column.multiple,
    types: column?.type === "record" ? [...column.types] : [],
    targetTableId: column?.type === "record" ? column.targetTableId : undefined,
    referenceFieldId: column?.type === "lookup" ? column.referenceFieldId : undefined,
    targetFieldId: column?.type === "lookup" ? column.targetFieldId : undefined,
    retired: column?.retired,
    multiline: column?.type === "text" && column.multiline,
    optionsText:
      column?.type === "select" || column?.type === "multi_select"
        ? column.options.map((option) => option.name).join("\n")
        : "",
  };
}

/**
 * Maps the column form to a column definition. Option lines keep the ID of the saved option at
 * the same position, so renaming a line in place keeps its cells.
 */
export function toColumnInput(
  values: ColumnFormValues,
  savedOptions: readonly { id: string }[] = [],
): z.input<typeof columnDefinition> {
  const base = { id: values.id, name: values.name, retired: values.retired };
  switch (values.type) {
    case "number":
      return {
        ...base,
        type: values.type,
        format: values.format,
        currency: values.format === "currency" ? values.currency : undefined,
        decimals: values.decimals,
      };
    case "actor":
      return { ...base, type: values.type, multiple: values.multiple };
    case "record":
      return {
        ...base,
        type: values.type,
        multiple: values.multiple,
        types: values.types,
        targetTableId: values.targetTableId || undefined,
      };
    case "lookup":
      return {
        ...base,
        type: values.type,
        referenceFieldId: values.referenceFieldId ?? "",
        targetFieldId: values.targetFieldId ?? "",
      };
    case "text":
      return { ...base, type: values.type, multiline: values.multiline };
    case "select":
    case "multi_select":
      return {
        ...base,
        type: values.type,
        options: values.optionsText
          .split("\n")
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name, index) => ({ id: savedOptions[index]?.id ?? crypto.randomUUID(), name })),
      };
    case "checkbox":
    case "date":
    case "datetime":
    case "url":
      return { ...base, type: values.type };
  }
}

const formFields = new Set([
  "name",
  "currency",
  "decimals",
  "types",
  "multiple",
  "multiline",
  "targetTableId",
  "referenceFieldId",
  "targetFieldId",
]);

/** Validates the form with the column contract and places each issue on the field that shows it. */
export const columnFormSchema = columnFormFields.superRefine((values, context) => {
  const parsed = columnDefinition.safeParse(toColumnInput(values));
  if (parsed.success) return;
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? "");
    let path = "type";
    if (formFields.has(field)) path = field;
    if (field === "options") path = "optionsText";
    const message =
      field === "name" && issue.code === "too_small" ? "Enter a column name." : issue.message;
    context.addIssue({ code: "custom", message, path: [path] });
  }
});
