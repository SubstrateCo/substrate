import type {
  CreateRelationFieldInput,
  PatchRelationsInput,
  ReadRelationsInput,
  RelationField,
  RelationValues,
  SearchRelationPeopleInput,
} from "@substrate/contracts/objects/relations";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { searchRelationPeople } from "../../core/actors/people";
import { activeExtensionSchema } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError } from "../../errors";
import { provisionExtensionFields, readExtensionSchema } from "./extensions/catalog";
import { visibleLookupSchema } from "./extensions/lookup-definitions";
import { resolveLookupValues } from "./extensions/lookups";
import { readExtensionReferences } from "./extensions/references";
import {
  editableRelation,
  relationColumn,
  requireRelationTarget,
} from "./extensions/relation-fields";
import { patchObjectExtensions } from "./extensions/repository";
import { scopedExtensionSchema } from "./extensions/scope";
import { storedExtensionValues } from "./extensions/values";
import { taskVariantFieldApplies } from "./variants/field-applicability";
import { readVariantMetadata } from "./variants/records";

async function createRelationField(ctx: RepositoryContext, input: CreateRelationFieldInput) {
  const { objectKey, field, expectedSchemaVersion } = input;
  return ctx.transaction(async (tx) => {
    await tx.requireOrganizationAdmin({ human: true });
    await requireRelationTarget(tx, field);
    const schema = await readExtensionSchema(tx, objectKey);
    if (schema.fields.some((item) => item.definition.id === field.id))
      throw new ConflictError("This field ID already exists.");
    const fields = activeExtensionSchema(schema)
      .fields.filter((item) => item.owner === "workspace")
      .map((item) => item.definition);
    const saved = await provisionExtensionFields(tx, {
      objectKey,
      expectedSchemaVersion,
      owner: "workspace",
      fields: [...fields, relationColumn(field)],
    });
    await tx.requireOrganizationAdmin({ human: true });
    tx.effects.hint({
      domain: "records",
      availabilityObject: objectKey,
      audience: realtimeKeys.organization(tx.scope.organizationId),
    });
    return { schemaVersion: saved.revision };
  });
}

export async function readRelations(
  ctx: RepositoryContext,
  input: ReadRelationsInput,
): Promise<RelationValues> {
  return readRelationValues(ctx, input);
}

async function readRelationValues(
  ctx: RepositoryContext,
  { objectKey, entityId }: ReadRelationsInput,
): Promise<RelationValues> {
  const access = await ctx.requireAccess(entityId, "view", { type: objectKey });
  const scopeId = access.entity.accessEntityId;
  const schema = await visibleLookupSchema(
    ctx,
    scopedExtensionSchema(await readExtensionSchema(ctx, objectKey), scopeId),
  );
  let fields = schema.fields.flatMap<RelationField>(({ definition }) =>
    definition.type === "lookup" ? definition : (editableRelation(definition) ?? []),
  );
  if (objectKey === "task" && fields.length) {
    const variants = await readVariantMetadata(ctx, { objectKey, scopeId }, entityId);
    if (variants) {
      const scope = {
        projectId: scopeId,
        selection: variants.selection?.variantId ?? null,
        variants: variants.catalog.variants.map((variant) => ({
          id: variant.id,
          fields: variant.fields.map((item) => item.fieldId),
        })),
      };
      fields = fields.filter((field) => taskVariantFieldApplies(scope, field.id));
    }
  }
  const references = fields.flatMap((field) => (field.type === "lookup" ? [] : [field.id]));
  fields = fields.filter(
    (field) => field.type !== "lookup" || references.includes(field.referenceFieldId),
  );
  const stored = await storedExtensionValues(ctx, schema, entityId, []);
  const cells = (await readExtensionReferences(ctx, schema, [entityId], references)).get(entityId);
  const lookupIds = fields.flatMap((field) => (field.type === "lookup" ? [field.id] : []));
  const lookups = lookupIds.length
    ? (await resolveLookupValues(ctx, schema, [entityId], lookupIds)).get(entityId)
    : undefined;
  const values: RelationValues["values"] = {};
  for (const field of fields) {
    if (field.type === "lookup") {
      values[field.id] = lookups?.[field.id] ?? { type: "lookup", values: [] };
      continue;
    }
    const target = field.type === "actor" ? "actor" : field.targetObjectKey;
    const visible = (cells?.[field.id] ?? []).flatMap((item) =>
      item.title !== null && item.entityType === target
        ? [{ entityType: target, entityId: item.entityId, title: item.title } as const]
        : [],
    );
    if (visible.length) values[field.id] = visible;
  }
  return { schemaVersion: schema.revision, version: stored?.version ?? 0, fields, values };
}

export function relationsRepository(ctx: RepositoryContext) {
  return {
    people: (input: SearchRelationPeopleInput) => searchRelationPeople(ctx, input),
    create: (input: CreateRelationFieldInput) => createRelationField(ctx, input),
    get: (input: ReadRelationsInput) => readRelations(ctx, input),
    patch: (input: PatchRelationsInput) =>
      ctx.transaction(async (tx) => {
        await patchObjectExtensions(tx, input, { allowReferences: true });
        return readRelationValues(tx, input);
      }),
  };
}
