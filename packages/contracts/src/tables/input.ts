import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const tableRowLimit = 10_000;
export const tableColumnLimit = 50;
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const ids = z.array(z.uuid()).max(100).refine(unique, "Use each ID once.");
const base = { id: z.uuid(), name: z.string().trim().min(1).max(100) };
const option = z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(100) });
const options = z
  .array(option)
  .max(100)
  .refine((items) => unique(items.map((item) => item.id)), "Use each option ID once.");
export const columnTypes = [
  "text",
  "number",
  "actor",
  "checkbox",
  "date",
  "datetime",
  "select",
  "multi_select",
  "url",
] as const;
const currencies = new Set(Intl.supportedValuesOf("currency"));
export const columnDefinition = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("text"), multiline: z.boolean().default(false) }),
  z
    .strictObject({
      ...base,
      type: z.literal("number"),
      format: z.enum(["number", "currency", "percent"]).default("number"),
      currency: z
        .string()
        .refine((value) => currencies.has(value), "Choose a supported currency code.")
        .optional(),
      decimals: z.number().int().min(0).max(10).default(2),
    })
    .refine(
      (value) => value.format !== "currency" || value.currency !== undefined,
      "Currency format requires a currency code.",
    ),
  z.strictObject({ ...base, type: z.literal("actor"), multiple: z.boolean().default(false) }),
  z.strictObject({ ...base, type: z.literal("checkbox") }),
  z.strictObject({ ...base, type: z.literal("date") }),
  z.strictObject({ ...base, type: z.literal("datetime") }),
  z.strictObject({ ...base, type: z.literal("select"), options }),
  z.strictObject({ ...base, type: z.literal("multi_select"), options }),
  z.strictObject({ ...base, type: z.literal("url") }),
]);
export type TableColumn = z.output<typeof columnDefinition>;
export const columnsSchema = z
  .array(columnDefinition)
  .max(tableColumnLimit)
  .refine((columns) => unique(columns.map((column) => column.id)), "Use each column ID once.");
export function validateColumns(input: z.input<typeof columnsSchema>) {
  return columnsSchema.parse(input);
}

export const cellValue = z.union([z.string().max(10_000), z.number(), z.boolean(), ids]);
export type CellValue = z.output<typeof cellValue>;
export type RowValues = Record<string, CellValue>;
export const rowValues = z
  .record(z.uuid(), cellValue)
  .refine((value) => Object.keys(value).length <= tableColumnLimit, "Too many cells.");
const dateOnly = z.iso
  .date()
  .refine(
    (value) => new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value,
    "Enter a real date.",
  );
const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
export function validateCellValue(column: TableColumn, value: CellValue): CellValue {
  switch (column.type) {
    case "text":
      return z.string().max(10_000).parse(value);
    case "number":
      return z.number().parse(value);
    case "checkbox":
      return z.boolean().parse(value);
    case "date":
      return dateOnly.parse(value);
    case "datetime":
      return dateTime.parse(value);
    case "url":
      return z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .parse(value);
    case "actor":
      return ids.max(column.multiple ? 100 : 1).parse(value);
    case "select":
      return z
        .string()
        .refine(
          (id) => column.options.some((option) => option.id === id),
          "Choose an option from this column.",
        )
        .parse(value);
    case "multi_select":
      return ids
        .refine(
          (values) => values.every((id) => column.options.some((option) => option.id === id)),
          "Choose options from this column.",
        )
        .parse(value);
  }
}

export const tableFilter = z.strictObject({
  fieldId: z.uuid(),
  operator: z.enum([
    "eq",
    "neq",
    "contains",
    "gt",
    "gte",
    "lt",
    "lte",
    "is_empty",
    "is_not_empty",
    "any_of",
    "none_of",
  ]),
  value: cellValue.optional(),
});
export type TableFilter = z.output<typeof tableFilter>;
export const tableSort = z.strictObject({ fieldId: z.uuid(), direction: z.enum(["asc", "desc"]) });
export const viewDefinition = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(100),
  filters: z.array(tableFilter).max(tableColumnLimit).default([]),
  sort: tableSort.nullable().default(null),
  visibleColumnIds: z.array(z.uuid()).max(tableColumnLimit).refine(unique).default([]),
});
export type TableView = z.output<typeof viewDefinition>;
export const tableList = z.object({ organizationId });
export const tableRequest = tableList.extend({ tableId: z.uuid() });
export const tableRowRequest = tableList.extend({ rowId: z.uuid() });
export const tableQueryFields = {
  tableId: z.uuid(),
  filters: z.array(tableFilter).max(tableColumnLimit).default([]),
  sort: tableSort.nullable().default(null),
  columnIds: z.array(z.uuid()).max(tableColumnLimit).refine(unique).optional(),
  cursor: z.string().max(100_000).optional(),
  limit: z.number().int().min(1).max(100).default(50),
};
export const queryRows = z.strictObject(tableQueryFields);
export type QueryRows = z.output<typeof queryRows>;
export const createTable = z.strictObject({
  requestId: z.uuid(),
  name: z.string().trim().min(1).max(200),
  columns: columnsSchema.default([]),
});
export type CreateTable = z.output<typeof createTable>;
export const updateTable = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  expectedSchemaVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(200).optional(),
  columns: columnsSchema.optional(),
  views: z.array(viewDefinition).max(20).optional(),
});
export type UpdateTable = z.output<typeof updateTable>;
export const rowMutation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    values: rowValues.default({}),
    sourceMessageId: z.uuid().optional(),
  }),
  z.strictObject({
    action: z.literal("update"),
    rowId: z.uuid(),
    expectedVersion: z.number().int().positive(),
    set: rowValues.default({}),
    clear: z.array(z.uuid()).max(tableColumnLimit).refine(unique).default([]),
  }),
  z.strictObject({
    action: z.literal("delete"),
    rowId: z.uuid(),
    expectedVersion: z.number().int().positive(),
  }),
]);
export const mutateRows = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  expectedSchemaVersion: z.number().int().positive(),
  mutations: z.array(rowMutation).min(1).max(100),
});
export type MutateRows = z.output<typeof mutateRows>;
export const shareTable = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  actorEntityId: z.uuid(),
  level: z.enum(["view", "comment", "edit", "owner"]).nullable(),
});
export type ShareTable = z.output<typeof shareTable>;
export const tablesWrite = z.discriminatedUnion("action", [
  createTable.extend({ action: z.literal("createTable") }),
  updateTable.extend({ action: z.literal("updateTable") }),
  mutateRows.extend({ action: z.literal("mutateRows") }),
  shareTable.extend({ action: z.literal("shareTable") }),
]);
export const tablesMutation = z.discriminatedUnion("action", [
  createTable.extend({ organizationId, action: z.literal("createTable") }),
  updateTable.extend({ organizationId, action: z.literal("updateTable") }),
  mutateRows.extend({ organizationId, action: z.literal("mutateRows") }),
  shareTable.extend({ organizationId, action: z.literal("shareTable") }),
]);
export const tablesQuery = queryRows.extend({ organizationId });
export type TablesWrite = z.input<typeof tablesMutation>;
