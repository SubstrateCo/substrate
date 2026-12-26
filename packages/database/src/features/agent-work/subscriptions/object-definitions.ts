import { objectField, type FieldOperator, type ObjectDefinition } from "../../../core/objects";
import { nativeScalarField, objectEventValue } from "../../../core/objects/events";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { authorizedObjectDefinition } from "../../objects/definitions";
import {
  fieldWatch,
  valueCondition,
  validCondition,
  matchesObjectChange,
  type FieldWatch,
  type ObjectValues,
  type ValueCondition,
} from "./object-conditions";
import { z } from "zod";

const tableId = z.uuid();

export function workflowDefinition(object: ObjectDefinition) {
  const fields: FieldWatch[] = [];
  for (const [id, field] of Object.entries(object.fields)) {
    if ((field.protected && !field.binding.events) || !field.operations.includes("read")) continue;
    if (object.identity.kind === "builtin" && field.binding.partition === "references") continue;
    const parsed = fieldWatch.safeParse({ id, type: field.type, owner: field.owner });
    if (!parsed.success) continue;
    const watch = parsed.data;
    if (field.type === "record" || field.type === "actor")
      watch.multiple = field.cardinality === "many";
    fields.push(watch);
  }
  return {
    id: object.identity.kind === "table" ? object.identity.tableId : object.identity.key,
    entityId: object.identity.kind === "table" ? object.identity.tableId : null,
    revision: object.revision,
    fields,
    object,
  };
}

/** Resolve through the same authorized definitions, codecs and bindings as the domain repositories. */
export async function objectDefinition(ctx: RepositoryContext, id: string) {
  const parsed = tableId.safeParse(id);
  try {
    const { definition } = await authorizedObjectDefinition(
      ctx,
      parsed.success ? { kind: "table", tableId: parsed.data } : { kind: "builtin", key: id },
    );
    return workflowDefinition(definition);
  } catch (error) {
    if (error instanceof AccessDeniedError) return null;
    throw error;
  }
}

export function compatibleFields(
  fields: readonly FieldWatch[],
  definition: ReturnType<typeof workflowDefinition>,
) {
  return fields.every(
    (field) =>
      field.type === "variant" ||
      definition.fields.some(
        (current) =>
          current.id === field.id &&
          current.type === field.type &&
          current.multiple === field.multiple &&
          (field.owner === undefined || current.owner === field.owner),
      ),
  );
}

export function normalizeWorkflowCondition(
  definition: ReturnType<typeof workflowDefinition>,
  condition: ValueCondition,
) {
  const field = objectField(definition.object, condition.fieldId, "read");
  const watch = definition.fields.find((field) => field.id === condition.fieldId);
  if (!watch || !validCondition(watch, condition))
    throw new ValidationError("Incompatible field condition.");
  if (definition.object.identity.kind === "builtin" && field.binding.partition !== "extensions") {
    if (!nativeScalarField(definition.object, condition.fieldId))
      throw new ValidationError("This native field does not record scalar patches.");
  } else {
    objectField(definition.object, condition.fieldId, "filter");
    const operators = {
      equals: "eq",
      current_equals: "eq",
      not_equals: "neq",
      gt: "gt",
      gte: "gte",
      lt: "lt",
      lte: "lte",
    } as const;
    let operation: FieldOperator = operators[condition.operator];
    if (condition.value === null)
      operation =
        condition.operator === "equals" || condition.operator === "current_equals"
          ? "is_empty"
          : "is_not_empty";
    if (field.operators && !field.operators.includes(operation))
      throw new ValidationError("This field does not permit that condition.");
    if (!field.binding.predicate) throw new ValidationError("This field has no condition binding.");
    // Compile with the existing trusted binding to enforce its operator and value allowlists.
    field.binding.predicate(operation, condition.value);
  }
  return valueCondition.parse({
    ...condition,
    value: condition.value === null ? null : field.codec.parse(condition.value),
  });
}

export function compatibleBinding(
  fields: readonly FieldWatch[],
  conditions: readonly ValueCondition[],
  definition: ReturnType<typeof workflowDefinition>,
) {
  if (!compatibleFields(fields, definition)) return false;
  try {
    for (const condition of conditions) {
      if (
        condition.operator === "current_equals" &&
        !fields.some((field) => field.type === "variant")
      )
        return false;
      if (!fields.some((field) => field.id === condition.fieldId)) return false;
      normalizeWorkflowCondition(definition, condition);
    }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof z.ZodError) return false;
    throw error;
  }
  return true;
}

export function matchesDefinedChange(
  definition: ReturnType<typeof workflowDefinition>,
  fields: readonly FieldWatch[],
  conditions: readonly ValueCondition[],
  before: ObjectValues,
  after: ObjectValues,
) {
  const normalize = (patch: ObjectValues) => {
    const values: ObjectValues = {};
    for (const field of fields) {
      if (field.type === "variant") continue;
      if (!Object.hasOwn(patch, field.id)) continue;
      const value = patch[field.id];
      values[field.id] =
        value === null
          ? null
          : objectEventValue.parse(
              objectField(definition.object, field.id, "read").codec.parse(value),
            );
    }
    return values;
  };
  try {
    return matchesObjectChange(fields, conditions, normalize(before), normalize(after));
  } catch (error) {
    if (error instanceof ValidationError || error instanceof z.ZodError) return false;
    throw error;
  }
}
