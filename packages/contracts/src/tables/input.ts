import { permissionLevels } from "../access/levels.ts";
import {
  columnsSchema,
  referenceableTypes,
  rowValues,
  type CellValue,
  type ObjectFieldDefinition,
} from "../objects/fields.ts";
import { organizationId, workspaceInput } from "../workspace.ts";
import { tableAutomationFields } from "./automation.ts";
import { tableFilter } from "./filters.ts";
import { z } from "zod";

export { tableFilter, type TableFilter } from "./filters.ts";

export {
  columnDefinition,
  columnTypes,
  columnsSchema,
  isReferenceableType,
  referenceableTypes,
  rowValues,
  validateCellValue,
} from "../objects/fields.ts";
export type {
  CellValue,
  ReferenceableType,
  RowValues,
  ObjectFieldDefinition as TableColumn,
} from "../objects/fields.ts";

const tableColumnLimit = 50;
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const name = z.string().trim().min(1).max(100);

/** Column types whose cells can title a row without a time zone or another record's title. */
export const primaryColumnTypes = ["text", "number", "url", "select", "date"] as const;
type PrimaryColumnType = (typeof primaryColumnTypes)[number];
export function canTitleRows(
  column: ObjectFieldDefinition,
): column is Extract<ObjectFieldDefinition, { type: PrimaryColumnType }> {
  return !column.retired && primaryColumnTypes.some((type) => type === column.type);
}

/** Record titles are null when the reader cannot open the referenced record. */
const recordReference = z.object({
  entityType: z.enum([...referenceableTypes, "actor"]),
  entityId: z.uuid(),
  title: z.string().nullable(),
  note: z.string().optional(),
});
export type RecordReference = z.output<typeof recordReference>;
const cellValue = rowValues.valueType;
/** Lookup cells are formatted, read-only strings, not writable lookup objects. */
const readCellValue = z.union([cellValue, z.array(recordReference)]);
export type ReadCellValue = z.output<typeof readCellValue>;
export type RowCells = Record<string, ReadCellValue>;
export const rowCells = z.record(z.uuid(), readCellValue);
const references = z.array(recordReference).min(1);
export function cellReferences(value: ReadCellValue | undefined): RecordReference[] {
  if (!Array.isArray(value)) return [];
  const parsed = references.safeParse(value);
  return parsed.success ? parsed.data : [];
}
/** Record cells are written and recorded in activity as IDs, never titles. */
export function writtenCellValue(value: ReadCellValue | undefined): CellValue | undefined {
  if (value === undefined) return undefined;
  const found = cellReferences(value);
  return found.length ? found.map((reference) => reference.entityId) : cellValue.parse(value);
}

const tableSort = z.strictObject({ fieldId: z.uuid(), direction: z.enum(["asc", "desc"]) });
const filters = z.array(tableFilter).max(tableColumnLimit).default([]);
const sort = tableSort.nullable().default(null);
const columnIds = z.array(z.uuid()).max(tableColumnLimit).refine(unique);
export const viewDefinition = z.strictObject({
  id: z.uuid(),
  name,
  filters,
  sort,
  visibleColumnIds: columnIds.default([]),
});
export type TableView = z.output<typeof viewDefinition>;
export const tableRequest = workspaceInput.extend({ tableId: z.uuid() });
export const archiveTable = tableRequest.extend({ archived: z.boolean() });
export const tableRowRequest = workspaceInput.extend({ rowId: z.uuid() });
/** The people who can be assigned in a table's actor cells. */
export const tablePeopleRequest = workspaceInput.extend({ tableEntityId: z.uuid() });
const tableQueryFields = {
  tableId: z.uuid(),
  ruleId: z.uuid().optional(),
  filters,
  sort,
  columnIds: columnIds.optional(),
  cursor: z.string().max(100_000).optional(),
  limit: z.number().int().min(1).max(100).default(50),
};
export const queryRows = z.strictObject(tableQueryFields);
export type QueryRows = z.output<typeof queryRows>;
const tableName = z.string().trim().min(1).max(200);
const version = z.number().int().positive();
const tableMetadataFields = {
  description: z.string().max(2000).optional(),
  aliases: z.array(name).max(100).optional(),
  terms: z
    .array(z.strictObject({ name, definition: z.string().max(2000) }))
    .max(100)
    .optional(),
  ...tableAutomationFields,
};
export const createTable = z.strictObject({
  requestId: z.uuid(),
  name: tableName,
  columns: columnsSchema.default([]),
  ...tableMetadataFields,
  /** Omitted: the first text column. Null: no row titles. */
  primaryColumnId: z.uuid().nullable().optional(),
});
export type CreateTable = z.output<typeof createTable>;
export const updateTable = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  expectedSchemaVersion: version,
  name: tableName.optional(),
  columns: columnsSchema.optional(),
  views: z.array(viewDefinition).max(20).optional(),
  ...tableMetadataFields,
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
    expectedVersion: version,
    set: rowValues.default({}),
    clear: columnIds.default([]),
    referenceNotes: z
      .array(z.strictObject({ fieldId: z.uuid(), entityId: z.uuid(), note: z.string() }))
      .optional(),
  }),
  z.strictObject({
    action: z.literal("apply"),
    rowId: z.uuid(),
    expectedVersion: version,
    actionId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("delete"),
    rowId: z.uuid(),
    expectedVersion: version,
  }),
]);
export const mutateRows = z.strictObject({
  requestId: z.uuid(),
  tableId: z.uuid(),
  expectedSchemaVersion: version,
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
