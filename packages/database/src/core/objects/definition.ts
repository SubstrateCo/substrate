import { ValidationError } from "../../errors";
import type { ObjectDefinition, ObjectField, ObjectFields } from "./api";

export function defineObject<const Definition extends ObjectDefinition>(
  definition: Definition,
): Definition {
  if (
    !definition.organizationId ||
    !Number.isSafeInteger(definition.revision) ||
    definition.revision < 1
  )
    throw new ValidationError("An object needs an organization and a positive schema revision.");
  const identity = definition.identity;
  if (!(identity.kind === "builtin" ? identity.key : identity.tableId))
    throw new ValidationError("An object needs a stable definition identity.");
  for (const [id, field] of Object.entries(definition.fields)) {
    if (!id || !field.owner || !field.binding.key)
      throw new ValidationError("Fields need a stable ID, owner and code-owned binding.");
    if (field.operations.includes("filter") && !field.binding.predicate)
      throw new ValidationError(`Field ${id} has no predicate binding.`);
    if (field.reference) {
      const { target, inverse } = field.reference;
      if (!inverse.trim() || (target.type === "table" ? !target.tableId : !target.types.length))
        throw new ValidationError(`Field ${id} needs a reference target and inverse field name.`);
    }
  }
  if (definition.primaryFieldId !== undefined) {
    const primary = objectField(definition, definition.primaryFieldId, "read");
    if (!primary.title) throw new ValidationError("The primary field cannot provide a title.");
  }
  return definition;
}

export function objectField(
  definition: ObjectDefinition,
  fieldId: string,
  operation: ObjectField["operations"][number],
): ObjectField {
  if (!Object.hasOwn(definition.fields, fieldId))
    throw new ValidationError(`Field ${fieldId} is not in this object. Reload its schema.`);
  const field = definition.fields[fieldId]!;
  if (!field.operations.includes(operation))
    throw new ValidationError(`Field ${fieldId} does not allow ${operation}.`);
  return field;
}

/** Resolve metadata keys only through a registry supplied by the composing repository. */
export function resolveObjectFields(
  fields: Iterable<readonly [string, ObjectField]>,
  allowedBindings?: ReadonlySet<string>,
): ObjectFields {
  const resolved: Record<string, ObjectField> = Object.create(null);
  for (const [id, field] of fields) {
    if (Object.hasOwn(resolved, id))
      throw new ValidationError(`Field ${id} is defined more than once.`);
    if (allowedBindings && !allowedBindings.has(field.binding.key))
      throw new ValidationError(`Unknown field binding ${field.binding.key}.`);
    resolved[id] = field;
  }
  return resolved;
}

/** Extensions cannot replace another owner's fields, including protected native fields. */
export function extendObject<const Fields extends ObjectFields>(
  definition: ObjectDefinition<Fields>,
  extensions: Iterable<readonly [string, ObjectField]>,
): ObjectDefinition {
  return defineObject({
    ...definition,
    fields: resolveObjectFields([...Object.entries(definition.fields), ...extensions]),
  });
}
