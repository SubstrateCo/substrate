import {
  columnsSchema,
  rowValues,
  validateCellValue,
  referenceableTypes,
  type RowValues,
} from "@substrate/contracts/objects/fields";
import { recordTypesWith } from "@substrate/contracts/records";

import { ValidationError } from "../../../errors";
import type { ObjectDefinition, ObjectFields } from "../api";
import { detectObjectChanges, normalizeObjectPatch } from "../changes";
import { extendObject, objectField } from "../definition";
import { scalarFieldBinding } from "../query";
import { castScalarText, scalarColumn } from "../storage/columns";
import { isWorkspaceObject, workspaceObjectTable } from "../storage/migrations/plan";
import { objectExtensionValues } from "./schema";
import { extensionReference, type ExtensionColumn } from "./types";
import { sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

export const extensionObjectKeys = recordTypesWith("extensions", true);
export type ExtensionObjectKey = (typeof extensionObjectKeys)[number];
export interface ExtensionField {
  owner: string;
  definition: ExtensionColumn;
}
export interface ExtensionSchema {
  organizationId: string;
  objectKey: ExtensionObjectKey;
  revision: number;
  writeRevision: number;
  retiredFieldIds: string[];
  fields: ExtensionField[];
}

/** Keep the complete catalog for ownership, restoration and ID collision checks. */
export function activeExtensionSchema<T extends ExtensionSchema>(schema: T): T {
  if (!schema.retiredFieldIds.length) return schema;
  return {
    ...schema,
    fields: schema.fields.filter(
      ({ definition }) => !schema.retiredFieldIds.includes(definition.id),
    ),
  };
}

export function requireExtensionObject(key: string): asserts key is ExtensionObjectKey {
  if (!extensionObjectKeys.some((value) => value === key))
    throw new ValidationError("This object does not support extension fields.");
}

export function parseExtensionFields(input: ExtensionColumn[]): ExtensionColumn[] {
  const parsed = columnsSchema.safeParse(input.map(({ reference: _reference, ...field }) => field));
  if (!parsed.success) throw new ValidationError("Invalid extension fields.");
  if (parsed.data.some((field) => field.type === "actor"))
    throw new ValidationError("Actor assignments must use native domain operations.");
  return parsed.data.map((parsedField, index) => {
    const field =
      parsedField.type === "record" && parsedField.targetTableId
        ? { ...parsedField, targetTableId: parsedField.targetTableId.toLowerCase() }
        : parsedField;
    const supplied = input[index]!.reference;
    if (supplied === undefined)
      return field.type === "record" && field.targetTableId
        ? { ...field, reference: extensionReference(field) }
        : field;
    const result = extensionReferenceSchema.safeParse(supplied);
    if (!result.success || field.type !== "record")
      throw new ValidationError("Invalid extension reference metadata.");
    const reference = result.data;
    const { target } = reference;
    if (target.type === "table") {
      if (field.types.length !== 1 || field.types[0] !== "table_row")
        throw new ValidationError("An exact table target requires a table-row record field.");
      if (field.targetTableId !== target.tableId)
        throw new ValidationError("Reference metadata must match the field's exact target table.");
    } else if (
      field.targetTableId !== undefined ||
      target.types.length !== field.types.length ||
      !field.types.every((type) => target.types.some((item) => item === type))
    )
      throw new ValidationError("Reference metadata must match the field's allowed entity types.");
    return { ...field, reference };
  });
}

const extensionReferenceSchema = z.strictObject({
  target: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("entities"),
      types: z
        .array(z.enum(referenceableTypes))
        .min(1)
        .refine((types) => new Set(types).size === types.length),
    }),
    z.strictObject({
      type: z.literal("table"),
      tableId: z.uuid().transform((id) => id.toLowerCase()),
    }),
  ]),
  inverse: z.literal("referenced_by_extension"),
});

/** Owner refreshes cannot remove fields or reinterpret stored values. */
export function validateExtensionRefresh(
  current: ExtensionField[],
  owner: string,
  proposed: ExtensionColumn[],
) {
  const byId = new Map(proposed.map((field) => [field.id, field]));
  for (const field of current) {
    const next = byId.get(field.definition.id);
    if (field.owner !== owner) {
      if (next) throw new ValidationError("Another owner controls this extension field.");
      continue;
    }
    if (!next) throw new ValidationError("Removing extension fields is not supported.");
    const before = { ...field.definition, name: "", reference: undefined };
    const after = { ...next, name: "", reference: undefined };
    if (!isDeepStrictEqual(before, after))
      throw new ValidationError("An existing extension field may only be renamed.");
  }
}

export function extensionDefinition(
  organizationId: string,
  schema: ExtensionSchema,
): ObjectDefinition {
  if (schema.organizationId !== organizationId)
    throw new ValidationError("The extension schema belongs to a different organization.");
  const fields: Record<string, ObjectFields[string]> = {};
  const table = isWorkspaceObject(schema.objectKey)
    ? workspaceObjectTable(organizationId, schema.objectKey)
    : undefined;
  for (const { owner, definition: field } of schema.fields) {
    if (field.type === "lookup") {
      const relation = schema.fields.find(
        ({ definition }) => definition.id === field.referenceFieldId,
      )?.definition;
      if (relation?.type !== "record") continue;
      fields[field.id] = {
        owner,
        label: field.name,
        type: field.type,
        cardinality: relation.multiple ? "many" : "one",
        operations: ["read"],
        operators: [],
        codec: {
          parse: () => {
            throw new ValidationError("Lookup fields are read-only.");
          },
          equals: Object.is,
        },
        // Only the authorized page hydrator can supply these values.
        binding: {
          key: field.id,
          partition: "lookup",
          select: sql`null`,
          read: (row) => row[field.id],
        },
      };
      continue;
    }
    const reference = field.type === "record";
    const column = table && !reference ? scalarColumn(field) : undefined;
    const physical = column ? sql`${table}.${column.name}` : undefined;
    let operations: ObjectFields[string]["operations"] = ["read", "write", "filter", "sort"];
    if (reference) operations = ["read", "write"];
    else if (field.type === "multi_select") operations = ["read", "write", "filter"];
    const codec: ObjectFields[string]["codec"] = {
      parse: (value) => {
        try {
          const parsed = rowValues.parse({ [field.id]: value });
          return validateCellValue(field, parsed[field.id]!);
        } catch {
          throw new ValidationError(`Invalid value for "${field.name}".`);
        }
      },
      equals: (before, after) => JSON.stringify(before) === JSON.stringify(after),
    };
    let binding: ObjectFields[string]["binding"];
    if (reference || field.type === "multi_select" || field.type === "actor") {
      const cell = physical ?? sql`${objectExtensionValues.values}->${field.id}`;
      binding = {
        key: field.id,
        partition: reference ? "references" : "extensions",
        select: cell,
        read: (record) => record[field.id],
        predicate: reference
          ? undefined
          : (operator, value) => {
              if (operator === "is_empty") return sql`${cell} IS NULL`;
              if (operator === "is_not_empty") return sql`${cell} IS NOT NULL`;
              const parsed = codec.parse(value);
              const operand = column
                ? sql`${sql.param(parsed)}::${column.type}`
                : sql`${JSON.stringify(parsed)}::jsonb`;
              if (operator === "eq") return sql`${cell} = ${operand}`;
              if (operator === "neq") return sql`${cell} IS DISTINCT FROM ${operand}`;
              throw new ValidationError("Unsupported extension predicate.");
            },
      };
    } else {
      binding = scalarFieldBinding({
        key: field.id,
        partition: "extensions",
        select:
          physical ??
          castScalarText(field.type, sql`${objectExtensionValues.values}->>${field.id}`),
        type: field.type,
        codec,
        read: (record) => record[field.id],
      });
    }
    fields[field.id] = {
      owner,
      label: field.name,
      type: field.type,
      cardinality: field.type === "multi_select" || (reference && field.multiple) ? "many" : "one",
      reference: extensionReference(field),
      operations,
      operators: reference ? [] : ["eq", "neq", "is_empty", "is_not_empty"],
      codec,
      binding,
    };
  }
  return {
    organizationId,
    identity: { kind: "builtin", key: schema.objectKey },
    revision: schema.revision,
    fields,
  };
}

/** Domain composition retains native bindings and rejects any colliding extension ID. */
export function mergeObjectExtensions(
  native: ObjectDefinition,
  schema: ExtensionSchema,
): ObjectDefinition {
  if (native.identity.kind !== "builtin" || native.identity.key !== schema.objectKey)
    throw new ValidationError("The extension schema belongs to a different object.");
  const extensions = extensionDefinition(native.organizationId, activeExtensionSchema(schema));
  const fields = schema.retiredFieldIds.length
    ? Object.fromEntries(
        Object.entries(native.fields).filter(([id]) => !schema.retiredFieldIds.includes(id)),
      )
    : native.fields;
  return extendObject(
    { ...native, fields, revision: schema.revision || native.revision },
    Object.entries(extensions.fields),
  );
}

export function extensionPatch(
  definition: ObjectDefinition,
  before: RowValues,
  set: RowValues,
  clear: string[],
) {
  // SAFETY: The extension codecs return only validated persisted cell values.
  const normalized = normalizeObjectPatch(definition, set) as RowValues;
  const values: RowValues = { ...before, ...normalized };
  if (new Set(clear).size !== clear.length)
    throw new ValidationError("Clear each extension field once.");
  if (clear.some((id) => Object.hasOwn(set, id)))
    throw new ValidationError("An extension field cannot be set and cleared together.");
  for (const id of clear) {
    objectField(definition, id, "write");
    delete values[id];
  }
  const changedFields = detectObjectChanges(definition, before, values).map(
    (change) => change.fieldId,
  );
  return { values, changedFields };
}
