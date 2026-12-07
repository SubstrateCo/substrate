import { permissionLevels } from "../access/levels.ts";
import { recordTypesWith, type EntityType } from "../records/registry.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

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
  "record",
] as const;
/**
 * Column types whose cell can title a row. Text and URLs name things; numbers and dates are
 * common row keys, such as an invoice number or a day; a select titles a row by its option name.
 * Checkboxes, date-times (their text depends on a time zone) and cells with several values or
 * other records' names cannot.
 */
export const primaryColumnTypes = ["text", "number", "url", "select", "date"] as const;
export type PrimaryColumnType = (typeof primaryColumnTypes)[number];
export function canTitleRows(
  column: TableColumn,
): column is Extract<TableColumn, { type: PrimaryColumnType }> {
  return primaryColumnTypes.some((type) => type === column.type);
}
/** Record types that a record column can reference: the types people link to messages. */
export const referenceableTypes = recordTypesWith("context", "link");
export type ReferenceableType = (typeof referenceableTypes)[number];
export function isReferenceableType(type: EntityType): type is ReferenceableType {
  return referenceableTypes.some((item) => item === type);
}
const referenceTypes = z
  .array(z.enum(referenceableTypes))
  .min(1)
  .max(referenceableTypes.length)
  .refine(unique, "Use each record type once.");
let currencies: Set<string> | undefined;
/** Hermes has no `Intl.supportedValuesOf`; there the code's form is checked, and the server checks the rest. */
function supportedCurrency(value: string) {
  if (!("supportedValuesOf" in Intl)) return /^[A-Z]{3}$/.test(value);
  currencies ??= new Set(Intl.supportedValuesOf("currency"));
  return currencies.has(value);
}
export const columnDefinition = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("text"), multiline: z.boolean().default(false) }),
  z
    .strictObject({
      ...base,
      type: z.literal("number"),
      format: z.enum(["number", "currency", "percent"]).default("number"),
      currency: z
        .string()
        .refine(supportedCurrency, "Choose a supported currency code.")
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
  z.strictObject({
    ...base,
    type: z.literal("record"),
    /** The record types a cell may reference. */
    types: referenceTypes,
    multiple: z.boolean().default(false),
  }),
]);
export type TableColumn = z.output<typeof columnDefinition>;
export const columnsSchema = z
  .array(columnDefinition)
  .max(tableColumnLimit)
  .refine((columns) => unique(columns.map((column) => column.id)), "Use each column ID once.");

export const cellValue = z.union([z.string().max(10_000), z.number(), z.boolean(), ids]);
export type CellValue = z.output<typeof cellValue>;
export type RowValues = Record<string, CellValue>;
export const rowValues = z
  .record(z.uuid(), cellValue)
  .refine((value) => Object.keys(value).length <= tableColumnLimit, "Too many cells.");
/**
 * A record that a record cell references, as a reader sees it. `title` is null when the reader
 * cannot open the record: show a locked placeholder, never a name.
 */
export const recordReference = z.object({
  entityType: z.enum(referenceableTypes),
  entityId: z.uuid(),
  title: z.string().nullable(),
});
export type RecordReference = z.output<typeof recordReference>;
/** A cell as rows return it: a record cell lists its references; other cells hold their value. */
export const readCellValue = z.union([cellValue, z.array(recordReference)]);
export type ReadCellValue = z.output<typeof readCellValue>;
export type RowCells = Record<string, ReadCellValue>;
export const rowCells = z.record(z.uuid(), readCellValue);
const references = z.array(recordReference).min(1);
/** The references of a record cell as rows return it. Other cells have none. */
export function cellReferences(value: ReadCellValue | undefined): RecordReference[] {
  const parsed = references.safeParse(value);
  return parsed.success ? parsed.data : [];
}
/** A cell as it is written and recorded in activity: a record cell holds record IDs. */
export function writtenCellValue(value: ReadCellValue | undefined): CellValue | undefined {
  if (value === undefined) return undefined;
  const found = cellReferences(value);
  return found.length ? found.map((reference) => reference.entityId) : cellValue.parse(value);
}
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
    case "record":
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
/** The people who can be assigned in a table's actor cells. */
export const tablePeopleRequest = tableList.extend({ tableEntityId: z.uuid() });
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
  /** The column whose cell titles each row. Omitted: the first text column. Null: no titles. */
  primaryColumnId: z.uuid().nullable().optional(),
});
export type CreateTable = z.output<typeof createTable>;
export const updateTable = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  expectedSchemaVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(200).optional(),
  columns: columnsSchema.optional(),
  views: z.array(viewDefinition).max(20).optional(),
  /** Omitted: unchanged. Null: rows have no titles. */
  primaryColumnId: z.uuid().nullable().optional(),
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
  level: z.enum(permissionLevels).nullable(),
});
export type ShareTable = z.output<typeof shareTable>;
/** Deletes a table and every row in it for good. Needs owner access. */
export const deleteTable = z.strictObject({ tableId: z.uuid() });
export const tablesMutation = z.discriminatedUnion("action", [
  createTable.extend({ organizationId, action: z.literal("createTable") }),
  updateTable.extend({ organizationId, action: z.literal("updateTable") }),
  mutateRows.extend({ organizationId, action: z.literal("mutateRows") }),
  shareTable.extend({ organizationId, action: z.literal("shareTable") }),
  deleteTable.extend({ organizationId, action: z.literal("deleteTable") }),
]);
export const tablesQuery = queryRows.extend({ organizationId });
export type TablesWrite = z.input<typeof tablesMutation>;
