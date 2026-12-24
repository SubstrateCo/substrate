import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import {
  fieldAvailabilityObject,
  isScalarField,
  type RowValues,
} from "@substrate/contracts/objects/fields";
import type { RelationField } from "@substrate/contracts/objects/relations";

import { requireAppsEnabled } from "../../../core/apps/access";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import type { ExtensionColumn } from "../../../core/objects/extensions/types";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";

export function editableRelation(
  field: ExtensionColumn,
): Exclude<RelationField, { type: "lookup" }> | undefined {
  if (
    field.type !== "record" ||
    field.types.length !== 1 ||
    field.reference?.target.type === "table"
  )
    return;
  const { id, name, multiple } = field;
  if (field.types[0] === "actor") return { id, name, multiple, type: "actor" };
  const target = fieldAvailabilityObject.safeParse(field.types[0]);
  if (target.success) return { id, name, multiple, type: "record", targetObjectKey: target.data };
}

export function relationColumn(field: RelationField): ExtensionColumn {
  if (field.type === "lookup") return field;
  const { id, name, multiple } = field;
  return {
    id,
    name,
    multiple,
    type: "record",
    types: field.type === "actor" ? ["actor"] : [field.targetObjectKey],
  };
}

export async function requireRelationTarget(ctx: RepositoryContext, field: RelationField) {
  if (field.type === "record")
    await requireAppsEnabled(ctx, requiredAppsForEntityType(field.targetObjectKey));
}

export function referencePatch(
  schema: ExtensionSchema,
  input: { set?: RowValues; clear?: string[] },
  allowScalars: boolean,
): RowValues {
  const references: RowValues = {};
  for (const id of [...Object.keys(input.set ?? {}), ...(input.clear ?? [])]) {
    const field = schema.fields.find((item) => item.definition.id === id)?.definition;
    if (field && allowScalars && isScalarField(field)) continue;
    if (!field || !editableRelation(field))
      throw new ValidationError("Unknown or unsupported reference field.");
    const value = input.set?.[id];
    if (value !== undefined) references[id] = value;
  }
  return references;
}
