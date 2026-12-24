import {
  isReferenceableType,
  type RowValues,
  type RecordReference,
} from "@substrate/contracts/objects/fields";

import { requireOpenAccess } from "../../../core/entities/archive";
import { accessContainerOn, displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import {
  objectExtensionReferences,
  objectExtensionValues,
} from "../../../core/objects/extensions/schema";
import { extensionReferenceKind } from "../../../core/objects/extensions/types";
import { isWorkspaceObject } from "../../../core/objects/storage/migrations/plan";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import { requireExtensionTargetMembership } from "./targets";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Callers must first authorize every source entity. */
export async function readExtensionReferences(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityIds: string[],
  fieldIds: string[],
) {
  const values = new Map<string, Record<string, RecordReference[]>>();
  if (!entityIds.length || !fieldIds.length) return values;
  const container = alias(entities, "extension_reference_container");
  const readable = readableJoinedEntity(ctx.scope, entities, container, "view");
  const rows = await ctx.db
    .select({
      entityId: objectExtensionReferences.entityId,
      fieldId: objectExtensionReferences.fieldId,
      referencedEntityId: objectExtensionReferences.referencedEntityId,
      entityType: entities.entityType,
      title: sql<string | null>`CASE WHEN ${readable} THEN ${displayTitle()} ELSE NULL END`,
    })
    .from(objectExtensionReferences)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, objectExtensionReferences.organizationId),
        eq(entities.entityId, objectExtensionReferences.referencedEntityId),
        isNull(entities.deletedAt),
        entityAppsEnabled(ctx.scope.organizationId, entities.entityType, ctx.scope.disabledApps),
      ),
    )
    .innerJoin(container, and(accessContainerOn(container), isNull(container.deletedAt)))
    .where(
      and(
        eq(objectExtensionReferences.organizationId, ctx.scope.organizationId),
        eq(objectExtensionReferences.objectKey, schema.objectKey),
        inArray(objectExtensionReferences.entityId, entityIds),
        inArray(objectExtensionReferences.fieldId, fieldIds),
      ),
    )
    .orderBy(asc(objectExtensionReferences.position));
  for (const row of rows) {
    if (!isReferenceableType(row.entityType)) continue;
    const cells = values.get(row.entityId) ?? {};
    const items = cells[row.fieldId] ?? [];
    items.push({
      entityId: row.referencedEntityId,
      entityType: row.entityType,
      title: row.title,
    });
    cells[row.fieldId] = items;
    values.set(row.entityId, cells);
  }
  return values;
}

export async function storedExtensionReferences(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
): Promise<RowValues> {
  const fieldIds = schema.fields
    .filter(({ definition }) => definition.type === "record")
    .map(({ definition }) => definition.id);
  if (!fieldIds.length) return {};
  const rows = await ctx.db
    .select({
      fieldId: objectExtensionReferences.fieldId,
      entityId: objectExtensionReferences.referencedEntityId,
    })
    .from(objectExtensionReferences)
    .where(
      and(
        eq(objectExtensionReferences.organizationId, ctx.scope.organizationId),
        eq(objectExtensionReferences.objectKey, schema.objectKey),
        eq(objectExtensionReferences.entityId, entityId),
        inArray(objectExtensionReferences.fieldId, fieldIds),
      ),
    )
    .orderBy(asc(objectExtensionReferences.position));
  const values: RowValues = {};
  for (const row of rows) {
    const cell = values[row.fieldId];
    values[row.fieldId] = [...(Array.isArray(cell) ? cell : []), row.entityId];
  }
  return values;
}

export async function writeExtensionReferences(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  before: RowValues,
  after: RowValues,
  changedFields: string[],
) {
  const fields = schema.fields.filter(
    ({ definition }) => definition.type === "record" && changedFields.includes(definition.id),
  );
  if (!fields.length) return;
  const added = fields.flatMap(({ definition }) => {
    const old = before[definition.id];
    const next = after[definition.id];
    return (Array.isArray(next) ? next : [])
      .filter((id) => !Array.isArray(old) || !old.includes(id))
      .map((id) => ({ id, definition }));
  });
  if (added.length) {
    const accesses = await ctx
      .requireAccessAll([...new Set(added.map(({ id }) => id))], "view")
      .catch((error) => {
        if (error instanceof AccessDeniedError || error instanceof AppDisabledError)
          throw new ValidationError("A referenced record is unavailable.");
        throw error;
      });
    const byId = new Map(accesses.map((access) => [access.entity.entityId, access]));
    for (const { id, definition } of added) {
      const access = byId.get(id);
      if (
        !access ||
        definition.type !== "record" ||
        !definition.types.some((type) => type === access.entity.entityType)
      )
        throw new ValidationError("A referenced record has the wrong type.");
      requireOpenAccess(access);
    }
  }
  await requireExtensionTargetMembership(
    ctx,
    fields.map(({ definition }) => {
      const value = after[definition.id];
      return { field: definition, entityIds: Array.isArray(value) ? value : [] };
    }),
  );
  await ctx.db.delete(objectExtensionReferences).where(
    and(
      eq(objectExtensionReferences.organizationId, ctx.scope.organizationId),
      eq(objectExtensionReferences.objectKey, schema.objectKey),
      eq(objectExtensionReferences.entityId, entityId),
      inArray(
        objectExtensionReferences.fieldId,
        fields.map(({ definition }) => definition.id),
      ),
    ),
  );
  const rows = fields.flatMap(({ definition }) => {
    const next = after[definition.id];
    return (Array.isArray(next) ? next : []).map((referencedEntityId, position) => ({
      organizationId: ctx.scope.organizationId,
      objectKey: schema.objectKey,
      entityId,
      fieldId: definition.id,
      kind: extensionReferenceKind(definition),
      referencedEntityId,
      position,
    }));
  });
  if (!rows.length) return;
  if (isWorkspaceObject(schema.objectKey)) {
    // Reference rows still require a shared FK parent. Scalars and versions stay local.
    await ctx.db
      .insert(objectExtensionValues)
      .values({ organizationId: ctx.scope.organizationId, objectKey: schema.objectKey, entityId })
      .onConflictDoNothing();
  }
  await ctx.db.insert(objectExtensionReferences).values(rows);
}
