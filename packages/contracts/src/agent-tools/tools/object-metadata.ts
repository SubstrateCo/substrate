import {
  columnsSchema,
  fieldDeletion,
  fieldAvailabilityObject,
  lookupCellValue,
  rowValues,
} from "../../objects/fields.ts";
import { relationField, type RelationValues } from "../../objects/relations.ts";
import { variantMetadata } from "../../objects/variants.ts";
import { entityTypes } from "../../records/registry.ts";
import { createTable } from "../../tables/input.ts";
import { projectLabels } from "../../tasks/labels.ts";
import { id } from "./shared.ts";
import { z } from "zod";

export const objectMetadata = z.object({
  identity: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("builtin"), key: z.string() }),
    z.object({ kind: z.literal("table"), tableId: id }),
  ]),
  name: z.string(),
  description: createTable.shape.description.optional(),
  aliases: createTable.shape.aliases.optional(),
  terms: createTable.shape.terms.optional(),
  rules: createTable.shape.rules.optional(),
  actions: createTable.shape.actions.optional(),
  revision: z.number().int().positive(),
  extensionRevision: z.number().int().nonnegative(),
  primaryFieldId: z.string().optional(),
  fields: z.array(
    z.object({
      id: z.string(),
      owner: z.string(),
      label: z.string(),
      description: z.string().optional(),
      type: z.string(),
      cardinality: z.enum(["one", "many"]),
      operations: z.array(z.enum(["read", "write", "filter", "sort"])),
      operators: z
        .array(
          z.enum([
            "eq",
            "neq",
            "contains",
            "gt",
            "gte",
            "lt",
            "lte",
            "any_of",
            "none_of",
            "is_empty",
            "is_not_empty",
          ]),
        )
        .optional(),
      protected: z.boolean(),
      ...fieldDeletion.shape,
      reference: z
        .object({
          target: z.discriminatedUnion("type", [
            z.object({ type: z.literal("entities"), types: z.array(z.enum(entityTypes)) }),
            z.object({ type: z.literal("table"), tableId: id }),
            z.object({ type: z.literal("unavailable") }),
          ]),
          inverse: z.string(),
          inverseName: z.string().optional(),
        })
        .optional(),
    }),
  ),
});

const metadataReference = z.object({
  entityId: id,
  entityType: fieldAvailabilityObject.or(z.literal("actor")),
  title: z.string(),
});
const relations: z.ZodType<RelationValues> = z.object({
  schemaVersion: z.int().nonnegative(),
  version: z.int().nonnegative(),
  fields: z.array(relationField),
  values: z.record(z.uuid(), z.union([z.array(metadataReference), lookupCellValue])),
});

/** Shared definition capabilities, not record grants or additional write-tool arguments. */
export const recordMetadata = z.object({
  objects: z.array(objectMetadata),
  variants: variantMetadata.optional(),
  relations: relations.optional(),
  extensions: z
    .object({
      schemaVersion: z.number().int().nonnegative(),
      version: z.number().int().nonnegative(),
      fields: columnsSchema,
      values: rowValues,
    })
    .optional(),
  project: z
    .object({
      id,
      taskLabels: projectLabels,
      taskExtensions: z.object({
        schemaVersion: z.number().int().nonnegative(),
        fields: columnsSchema,
      }),
    })
    .optional(),
});

/** Opt in to schema discovery on lists that support creation metadata. */
export const creationMetadataInput = {
  includeMetadata: z
    .boolean()
    .optional()
    .describe("Include shared field definitions and scalar extension schema before creation."),
};

/** Schema discovery before a record exists; no record values or grants. */
export const creationMetadata = z.object({
  objects: z.array(objectMetadata),
  extensions: z.object({
    schemaVersion: z.number().int().nonnegative(),
    fields: columnsSchema,
  }),
});
