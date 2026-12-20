import type { ObjectDefinition, ObjectFields, ObjectRecord, ObjectValues } from "./api";
import { objectField } from "./definition";

export type ObjectProjection<Fields extends ObjectFields, Key extends keyof Fields> = {
  [Id in Key]: Fields[Id]["binding"]["select"];
};

/** Only requested public keys are selected. Hidden sort/filter fields do not leak into this map. */
export function objectProjection<
  const Fields extends ObjectFields,
  const Keys extends readonly (keyof Fields & string)[],
>(definition: ObjectDefinition<Fields>, fieldIds: Keys): ObjectProjection<Fields, Keys[number]> {
  // SAFETY: Every requested key is checked and maps directly to its original typed selection.
  return Object.fromEntries(
    fieldIds.map((id) => [id, objectField(definition, id, "read").binding.select]),
  ) as ObjectProjection<Fields, Keys[number]>;
}

export function objectTitle(definition: ObjectDefinition, values: Readonly<ObjectRecord>): string {
  if (definition.primaryFieldId === undefined) return "";
  const field = objectField(definition, definition.primaryFieldId, "read");
  if (!Object.hasOwn(values, definition.primaryFieldId)) return "";
  const value = values[definition.primaryFieldId];
  if (value === undefined || value === null || !field.title) return "";
  return Array.from(field.title(value).trim()).slice(0, 500).join("");
}

export function readObjectValues<Fields extends ObjectFields>(
  definition: ObjectDefinition<Fields>,
  record: Readonly<ObjectRecord>,
  fieldIds: readonly (keyof Fields & string)[] = Object.keys(definition.fields),
): Partial<ObjectValues<Fields>> {
  // SAFETY: The definition's binding supplies the value type for each validated requested key.
  return Object.fromEntries(
    fieldIds.map((id) => [id, objectField(definition, id, "read").binding.read(record)]),
  ) as Partial<ObjectValues<Fields>>;
}
