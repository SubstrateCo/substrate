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
export type FieldWatch = z.infer<typeof fieldWatch>;
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const objectValues = z.record(z.string(), z.union([scalar, z.array(z.uuid())]));
export type ObjectValues = z.infer<typeof objectValues>;
export const valueCondition = z.discriminatedUnion("operator", [
  z.strictObject({
    fieldId: z.string(),
    operator: z.enum(["equals", "not_equals"]),
    value: scalar,
  }),
  z.strictObject({
    fieldId: z.string(),
    operator: z.enum(["gt", "gte", "lt", "lte"]),
    value: z.number(),
  }),
]);
export type ValueCondition = z.infer<typeof valueCondition>;
export const bindingInput = z.strictObject({
  definitionId: z.string().min(1),
  expectedRevision: z.number().int().nonnegative(),
  fields: z
    .array(fieldWatch)
    .min(1)
    .max(50)
    .refine((fields) => new Set(fields.map((f) => f.id)).size === fields.length),
  conditions: z.array(valueCondition).max(50).default([]),
});

export function validCondition(field: FieldWatch, condition: ValueCondition) {
  if (condition.fieldId !== field.id) return false;
  if (field.type === "actor" || field.type === "record" || field.type === "multi_select")
    return false;
  if (condition.operator !== "equals" && condition.operator !== "not_equals")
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
  const changed = new Set(
    [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null),
    ),
  );
  if (!fields.some((field) => changed.has(field.id))) return false;
  return conditions.every((condition) => {
    const field = fields.find((field) => field.id === condition.fieldId);
    if (!field || !validCondition(field, condition) || !changed.has(field.id)) return false;
    const value = after[field.id] ?? null;
    const number = z.number().safeParse(value);
    switch (condition.operator) {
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
