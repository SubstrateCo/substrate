import {
  isReferenceableType,
  validateCellValue,
  type RowValues,
  type RecordReference,
} from "@substrate/contracts/objects/fields";

import { workspacePeople } from "../../../core/actors/people";
import { requireOpenAccess } from "../../../core/entities/archive";
import { accessContainerOn, displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import {
  objectExtensionReferences,
  objectExtensionValues,
} from "../../../core/objects/extensions/schema";
import {
  extensionReferenceKind,
  type ExtensionColumn,
} from "../../../core/objects/extensions/types";
import { isWorkspaceObject } from "../../../core/objects/storage/migrations/plan";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { editableRelation } from "./relation-fields";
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
  const peopleIds = rows
    .filter((row) => row.entityType === "actor")
    .map((row) => row.referencedEntityId);
  const names = new Map(
    peopleIds.length
      ? (await workspacePeople(ctx.db, ctx.scope, peopleIds)).map((person) => [
          person.entityId,
          person.name,
        ])
      : [],
  );
  for (const row of rows) {
    if (row.entityType === "actor") {
      if (!names.has(row.referencedEntityId)) continue;
    } else if (!isReferenceableType(row.entityType)) continue;
    const cells = values.get(row.entityId) ?? {};
    const items = cells[row.fieldId] ?? [];
    items.push({
      entityId: row.referencedEntityId,
      entityType: row.entityType,
      title: row.entityType === "actor" ? names.get(row.referencedEntityId)! : row.title,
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

type Target = { id: string; definition: ExtensionColumn; added: boolean };

function submittedTargets(schema: ExtensionSchema, before: RowValues, set: RowValues): Target[] {
  return Object.entries(set).flatMap(([fieldId, value]) => {
    const definition = schema.fields.find((item) => item.definition.id === fieldId)?.definition;
    if (!definition || !editableRelation(definition) || schema.retiredFieldIds.includes(fieldId))
      throw new ValidationError("Unknown reference field.");
    try {
      const ids = validateCellValue(definition, value);
      if (
        Array.isArray(ids) &&
        ids.length &&
        new Set(ids.map((id) => id.toLowerCase())).size === ids.length
      ) {
        const old = before[fieldId];
        const existing = new Set(Array.isArray(old) ? old : []);
        return ids.map((value) => {
          const id = value.toLowerCase();
          return { id, definition, added: !existing.has(id) };
        });
      }
    } catch {
      throw new ValidationError("Invalid reference value.");
    }
    throw new ValidationError("Use distinct target IDs, or clear the reference field.");
  });
}

async function requireTargets(
  ctx: RepositoryContext,
  targets: Target[],
  scopes?: Map<string, string>,
) {
  const people = new Set<string>();
  const records = targets.filter(({ id, definition }) => {
    if (definition.type !== "record" || definition.types[0] !== "actor") return true;
    people.add(id);
    return false;
  });
  if (people.size && (await workspacePeople(ctx.db, ctx.scope, [...people])).length !== people.size)
    throw new ValidationError("A referenced person is unavailable.");
  if (records.length) {
    const accesses = await ctx
      .requireAccessAll([...new Set(records.map(({ id }) => id))], "view")
      .catch((error) => {
        if (error instanceof AccessDeniedError || error instanceof AppDisabledError)
          throw new ValidationError("A referenced record is unavailable.");
        throw error;
      });
    const byId = new Map(accesses.map((access) => [access.entity.entityId, access]));
    for (const { id, definition, added } of records) {
      const access = byId.get(id);
      if (
        !access ||
        definition.type !== "record" ||
        !definition.types.some((type) => type === access.entity.entityType)
      )
        throw new ValidationError("A referenced record has the wrong type.");
      if (scopes && scopes.get(id) !== access.entity.accessEntityId)
        throw new ConflictError("A referenced record moved. Reload the record and try again.");
      if (added) requireOpenAccess(access);
    }
    return new Map(accesses.map(({ entity }) => [entity.entityId, entity.accessEntityId]));
  }
}

export async function prepareReferenceWrite(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  before: RowValues,
  after: RowValues,
  changedFields: string[],
  submitted?: RowValues,
  expectedValues?: Record<string, string[]>,
) {
  if (schema.organizationId !== ctx.scope.organizationId) throw new AccessDeniedError();
  const targets = submittedTargets(schema, before, submitted ?? {});
  const fields = schema.fields.filter(
    ({ definition }) => definition.type === "record" && changedFields.includes(definition.id),
  );
  // A replacement or clear must not silently remove links omitted from the reader's list.
  for (const { definition } of fields) {
    const old = before[definition.id];
    const next = after[definition.id];
    const previousIds = new Set(Array.isArray(old) ? old : []);
    const nextIds = new Set(Array.isArray(next) ? next.map((id) => id.toLowerCase()) : []);
    for (const id of previousIds)
      if (!nextIds.has(id)) targets.push({ id, definition, added: false });
    if (!submitted || !Object.hasOwn(submitted, definition.id))
      for (const id of nextIds)
        if (!previousIds.has(id)) targets.push({ id, definition, added: true });
  }
  const scopes = await requireTargets(ctx, targets);
  // Visibility can expand without a record version change. Compare only after authorizing
  // submitted and removed targets so a guessed hidden ID cannot be confirmed.
  for (const [fieldId, expected] of Object.entries(expectedValues ?? {})) {
    const current = before[fieldId] ?? [];
    if (
      !Array.isArray(current) ||
      current.length !== expected.length ||
      expected.some((id, index) => current[index] !== id)
    )
      throw new ConflictError("The extension values changed. Reload them and try again.");
  }
  if (!fields.length && !targets.length) return;
  await requireExtensionTargetMembership(
    ctx,
    fields.map(({ definition }) => {
      const value = after[definition.id];
      return { field: definition, entityIds: Array.isArray(value) ? value : [] };
    }),
  );
  return {
    save: async () => {
      if (!fields.length) return;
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
          .values({
            organizationId: ctx.scope.organizationId,
            objectKey: schema.objectKey,
            entityId,
          })
          .onConflictDoNothing();
      }
      await ctx.db.insert(objectExtensionReferences).values(rows);
    },
    // A replacement may have waited for another writer. Recheck even on clear or reorder.
    recheck: () => requireTargets(ctx, targets, scopes),
  };
}
