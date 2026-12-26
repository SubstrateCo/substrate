import { contactRecordTypes } from "../contacts/records.ts";
import { numberValueFormats } from "../formatting.ts";
import { recordTypesWith, type EntityType } from "../records/registry.ts";
import { taskRecordTypes, type TaskRecordType } from "../tasks/records.ts";
import { utcTimestamp } from "../timestamps.ts";
import { z } from "zod";

export const fieldAvailabilityObject = z.enum(
  recordTypesWith("extensions", true).filter(
    (key): key is TaskRecordType | keyof typeof contactRecordTypes =>
      Object.hasOwn(taskRecordTypes, key) || Object.hasOwn(contactRecordTypes, key),
  ),
);

export const changeObjectFieldAvailabilityInput = z
  .strictObject({
    objectKey: fieldAvailabilityObject,
    fieldId: z.string().min(1).max(100),
    action: z.enum(["retire", "restore"]),
    expectedSchemaVersion: z.number().int().nonnegative(),
    projectEntityId: z.uuid().toLowerCase().optional(),
  })
  .refine(({ objectKey, projectEntityId }) => !projectEntityId || objectKey === "task");
export type ChangeObjectFieldAvailability = z.infer<typeof changeObjectFieldAvailabilityInput>;

/** Definition deletion is independent of writing, clearing or hiding a value. */
export const fieldDeletion = z.object({
  requiredForIdentity: z.boolean(),
  canDelete: z.literal(false),
});
export type FieldDeletion = z.infer<typeof fieldDeletion>;

export function fieldDeletionPolicy(
  definition: { readonly primaryFieldId?: string },
  fieldId: string,
): FieldDeletion {
  return {
    requiredForIdentity: definition.primaryFieldId === fieldId,
    // Discovery does not grant access to the internal retirement command.
    canDelete: false,
  };
}

const fieldLimit = 50;
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const ids = z.array(z.uuid()).max(100).refine(unique, "Use each ID once.");
const name = z.string().trim().min(1).max(100);
const base = {
  id: z.uuid(),
  name,
  description: z.string().max(2000).optional(),
  retired: z.boolean().optional(),
};
const option = z.strictObject({ id: base.id, name });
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
  "lookup",
] as const;
/** Record types that a record column can reference: the types people link to messages. */
export const referenceableTypes = recordTypesWith("context", true);
export type ReferenceableType = (typeof referenceableTypes)[number];
export function isReferenceableType(type: EntityType): type is ReferenceableType {
  return referenceableTypes.some((item) => item === type);
}
const referenceTypes = z
  .array(z.enum([...referenceableTypes, "actor"]))
  .min(1)
  .max(referenceableTypes.length)
  .refine(unique, "Use each record type once.")
  .refine(
    (types) => !types.includes("actor") || types.length === 1,
    "Actor references cannot be combined with other record types.",
  );
const currencies = new Set(Intl.supportedValuesOf("currency"));
export const lookupField = z.strictObject({
  ...base,
  type: z.literal("lookup"),
  referenceFieldId: z.uuid().toLowerCase(),
  targetFieldId: z.string().trim().min(1).max(100),
});
export type LookupField = z.output<typeof lookupField>;
export const columnDefinition = z.discriminatedUnion("type", [
  lookupField,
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
  z
    .strictObject({
      ...base,
      type: z.literal("record"),
      /** The record types a cell may reference. */
      types: referenceTypes,
      multiple: z.boolean().default(false),
      targetTableId: z.uuid().optional(),
      inverseName: z.string().max(100).optional(),
    })
    .superRefine((column, context) => {
      const rows = column.types.includes("table_row");
      if (rows && (column.types.length !== 1 || !column.targetTableId)) {
        context.addIssue({
          code: "custom",
          path: ["targetTableId"],
          message: "Table row references require exactly one target table and only table_row.",
        });
      } else if (!rows && column.targetTableId !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["targetTableId"],
          message: "Only table row references can target a table.",
        });
      }
    }),
]);
export type ObjectFieldDefinition = z.output<typeof columnDefinition>;
export function isScalarField(field: ObjectFieldDefinition) {
  return (
    field.type === "text" ||
    field.type === "number" ||
    field.type === "checkbox" ||
    field.type === "date" ||
    field.type === "datetime" ||
    field.type === "select" ||
    field.type === "multi_select" ||
    field.type === "url"
  );
}
export const columnsSchema = z
  .array(columnDefinition)
  .max(fieldLimit)
  .refine((columns) => unique(columns.map((column) => column.id)), "Use each column ID once.");

const text = z.string().max(10_000);
const cellValue = z.union([text, z.number(), z.boolean(), ids]);
export type CellValue = z.output<typeof cellValue>;
export type RowValues = Record<string, CellValue>;
export const rowValues = z
  .record(z.uuid(), cellValue)
  .refine((value) => Object.keys(value).length <= fieldLimit, "Too many cells.");
/**
 * A record that a record cell references, as a reader sees it. `title` is null when the reader
 * cannot open the record: show a locked placeholder, never a name.
 */
export type RecordReference = {
  entityType: ReferenceableType | "actor";
  entityId: string;
  title: string | null;
};
export const lookupCellValue = z.object({
  type: z.literal("lookup"),
  values: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
export type LookupCellValue = z.output<typeof lookupCellValue>;
/** A cell as rows return it: a record cell lists its references; other cells hold their value. */
export type ReadCellValue = CellValue | RecordReference[] | LookupCellValue;
export type RowCells = Record<string, ReadCellValue>;

const dateOnly = z.iso.date("Enter a real date.");
export function validateCellValue(column: ObjectFieldDefinition, value: CellValue): CellValue {
  if (column.retired) throw new Error("Retired fields are read-only.");
  switch (column.type) {
    case "lookup":
      throw new Error("Lookup fields are read-only.");
    case "text":
      return text.parse(value);
    case "number":
      return z.number().parse(value);
    case "checkbox":
      return z.boolean().parse(value);
    case "date":
      return dateOnly.parse(value);
    case "datetime":
      return utcTimestamp.parse(value);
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
