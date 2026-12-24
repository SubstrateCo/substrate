import { numberValueFormats } from "../formatting.ts";
import { recordTypesWith, type EntityType } from "../records/registry.ts";
import { z } from "zod";

const tableColumnLimit = 50;
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const ids = z.array(z.uuid()).max(100).refine(unique, "Use each ID once.");
const name = z.string().trim().min(1).max(100);
const base = { id: z.uuid(), name };
const option = z.strictObject(base);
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
/** Record types that a record column can reference: the types people link to messages. */
export const referenceableTypes = recordTypesWith("context", true);
export type ReferenceableType = (typeof referenceableTypes)[number];
export function isReferenceableType(type: EntityType): type is ReferenceableType {
  return referenceableTypes.some((item) => item === type);
}
const referenceTypes = z
  .array(z.enum(referenceableTypes))
  .min(1)
  .max(referenceableTypes.length)
  .refine(unique, "Use each record type once.");
const currencies = new Set(Intl.supportedValuesOf("currency"));
export const columnDefinition = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("text"), multiline: z.boolean().default(false) }),
  z
    .strictObject({
      ...base,
      type: z.literal("number"),
      format: z.enum(numberValueFormats).default("number"),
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

const text = z.string().max(10_000);
const cellValue = z.union([text, z.number(), z.boolean(), ids]);
export type CellValue = z.output<typeof cellValue>;
export type RowValues = Record<string, CellValue>;
export const rowValues = z
  .record(z.uuid(), cellValue)
  .refine((value) => Object.keys(value).length <= tableColumnLimit, "Too many cells.");
/**
 * A record that a record cell references, as a reader sees it. `title` is null when the reader
 * cannot open the record: show a locked placeholder, never a name.
 */
const recordReference = z.object({
  entityType: z.enum(referenceableTypes),
  entityId: z.uuid(),
  title: z.string().nullable(),
});
export type RecordReference = z.output<typeof recordReference>;
/** A cell as rows return it: a record cell lists its references; other cells hold their value. */
const readCellValue = z.union([cellValue, z.array(recordReference)]);
export type ReadCellValue = z.output<typeof readCellValue>;
export type RowCells = Record<string, ReadCellValue>;
export const rowCells = z.record(z.uuid(), readCellValue);
const references = z.array(recordReference).min(1);
/** The references of a record cell as rows return it. Other cells have none. */
export function cellReferences(value: ReadCellValue | undefined): RecordReference[] {
  if (!Array.isArray(value)) return [];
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
      return text.parse(value);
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
