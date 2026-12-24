import { fieldAvailabilityObject, lookupField, type LookupCellValue } from "./fields.ts";
import { z } from "zod";

const id = z.uuid().toLowerCase();
const base = { id, name: z.string().trim().min(1).max(100), multiple: z.boolean() };
export const relationField = z.discriminatedUnion("type", [
  lookupField,
  z.strictObject({ ...base, type: z.literal("record"), targetObjectKey: fieldAvailabilityObject }),
  z.strictObject({ ...base, type: z.literal("actor") }),
]);
export type RelationField = z.output<typeof relationField>;
export type ObjectKey = z.output<typeof fieldAvailabilityObject>;
export type { LookupCellValue as LookupCell } from "./fields.ts";
export const searchRelationPeopleInput = z.strictObject({
  query: z.string().trim().max(200),
  limit: z.coerce.number().int().positive().max(50),
});
export type SearchRelationPeopleInput = z.output<typeof searchRelationPeopleInput>;
export const lookupTargets = z.array(
  z.strictObject({
    referenceFieldId: id,
    fields: z.array(z.strictObject({ id: z.string(), label: z.string() })),
  }),
);
export type LookupTargets = z.output<typeof lookupTargets>;
const version = z.int().nonnegative();
export const createRelationFieldInput = z.strictObject({
  objectKey: fieldAvailabilityObject,
  expectedSchemaVersion: version,
  field: relationField,
});
export type CreateRelationFieldInput = z.output<typeof createRelationFieldInput>;
export const readRelationsInput = z.strictObject({
  objectKey: fieldAvailabilityObject,
  entityId: id,
});
export type ReadRelationsInput = z.output<typeof readRelationsInput>;
const ids = z
  .array(id)
  .max(100)
  .refine((items) => new Set(items).size === items.length, "Use each ID once.");
export const patchRelationsInput = readRelationsInput
  .extend({
    expectedSchemaVersion: version,
    expectedVersion: version,
    expectedValues: z.record(z.uuid().lowercase(), ids),
    set: z.record(z.uuid().lowercase(), ids.min(1)).optional(),
    clear: ids.max(50).optional(),
  })
  .refine((input) => {
    const keys = [...Object.keys(input.set ?? {}), ...(input.clear ?? [])];
    return (
      keys.length > 0 &&
      keys.length <= 50 &&
      new Set(keys).size === keys.length &&
      Object.keys(input.expectedValues).length === keys.length &&
      keys.every((key) => Object.hasOwn(input.expectedValues, key))
    );
  }, "Set or clear each field once.");
export type PatchRelationsInput = z.output<typeof patchRelationsInput>;
export type RelationItem = {
  entityId: string;
  entityType: ReadRelationsInput["objectKey"] | "actor";
  title: string;
};
export type RelationValues = {
  schemaVersion: number;
  version: number;
  fields: RelationField[];
  values: Record<string, RelationItem[] | LookupCellValue>;
};
