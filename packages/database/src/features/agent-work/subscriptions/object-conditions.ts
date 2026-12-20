import { changedObjectEventFields, objectEventValues } from "../../../core/objects/events";
import { z } from "zod";

export const fieldWatch = z.strictObject({
  id: z.string().min(1).max(100),
  owner: z.string().min(1).optional(),
  type: z.enum([
    "text",
    "url",
    "number",
    "checkbox",
    "date",
    "datetime",
    "select",
    "multi_select",
    "actor",
    "record",
  ]),
  multiple: z.boolean().optional(),
});
export const variantWatchId = "$substrate:variant";
export const variantWatchInput = z.strictObject({
  scopeId: z.uuid(),
  variantId: z.uuid(),
  expectedRevision: z.number().int().positive(),
  changedTo: z.literal(true).optional(),
  fromStateId: z.uuid().optional(),
  toStateId: z.uuid().optional(),
});
export type VariantWatch = z.infer<typeof variantWatchInput> & {
  id: typeof variantWatchId;
  type: "variant";
  lifecycleId?: string;
  owner?: never;
  multiple?: never;
};
export type FieldWatch = z.infer<typeof fieldWatch> | VariantWatch;
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const objectValues = objectEventValues;
export type ObjectValues = z.infer<typeof objectValues>;
export const valueCondition = z.discriminatedUnion("operator", [
  z.strictObject({
    fieldId: z.string(),
    operator: z.enum(["equals", "not_equals", "current_equals"]),
    value: scalar,
  }),
  z.strictObject({
    fieldId: z.string(),
    operator: z.enum(["gt", "gte", "lt", "lte"]),
    value: z.number(),
  }),
]);
export type ValueCondition = z.infer<typeof valueCondition>;
export const bindingInput = z
  .strictObject({
    definitionId: z.string().min(1),
    expectedRevision: z.number().int().nonnegative(),
    fields: z
      .array(fieldWatch)
      .max(50)
      .refine(
        (fields) =>
          new Set(fields.map((f) => f.id)).size === fields.length &&
          fields.every((f) => f.id !== variantWatchId),
      ),
    conditions: z.array(valueCondition).max(50).default([]),
    variant: variantWatchInput.optional(),
  })
  .refine((input) => input.fields.length > 0 || input.variant !== undefined)
  .refine(
    (input) =>
      input.variant !== undefined ||
      !input.conditions.some((condition) => condition.operator === "current_equals"),
  );

export function validCondition(field: FieldWatch, condition: ValueCondition) {
  if (field.type === "variant") return false;
  if (condition.fieldId !== field.id) return false;
  if (field.type === "actor" || field.type === "record" || field.type === "multi_select")
    return false;
  if (
    condition.operator !== "equals" &&
    condition.operator !== "not_equals" &&
    condition.operator !== "current_equals"
  )
    return field.type === "number";
  if (condition.value === null) return true;
  if (field.type === "number") return z.number().safeParse(condition.value).success;
  if (field.type === "checkbox") return z.boolean().safeParse(condition.value).success;
  if (!z.string().safeParse(condition.value).success) return false;
  if (field.type === "date") return z.iso.date().safeParse(condition.value).success;
  if (field.type === "datetime")
    return z.iso.datetime({ offset: true }).safeParse(condition.value).success;
  return true;
}

/** Audit patches contain only changed keys. Absence is a cleared value, not a current-row lookup. */
export function matchesObjectChange(
  fields: readonly FieldWatch[],
  conditions: readonly ValueCondition[],
  before: ObjectValues,
  after: ObjectValues,
) {
  const changed = new Set(changedObjectEventFields(before, after));
  if (!fields.some((field) => changed.has(field.id))) return false;
  return conditions.every((condition) => {
    const field = fields.find((field) => field.id === condition.fieldId);
    if (!field || !validCondition(field, condition) || !changed.has(field.id)) return false;
    const value = after[field.id] ?? null;
    const number = z.number().safeParse(value);
    switch (condition.operator) {
      case "current_equals":
        return false;
      case "equals":
        return value === condition.value;
      case "not_equals":
        return value !== condition.value;
      case "gt":
        return number.success && number.data > condition.value;
      case "gte":
        return number.success && number.data >= condition.value;
      case "lt":
        return number.success && number.data < condition.value;
      case "lte":
        return number.success && number.data <= condition.value;
    }
  });
}
