import { isScalarField, type RowValues, type RowCells } from "@substrate/contracts/objects/fields";

import { requireOpenAccess } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import type { ObjectPredicate } from "../../../core/objects/api";
import { objectField } from "../../../core/objects/definition";
import type { VariantChange } from "../../../core/objects/events";
import {
  extensionDefinition,
  extensionPatch,
  type ExtensionObjectKey,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";
import {
  objectExtensionReferences,
  objectExtensionSchemas,
} from "../../../core/objects/extensions/schema";
import { compileObjectQuery } from "../../../core/objects/query";
import { entityCursor, pageSize, type RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { nativeTaskSelection } from "../../tasks/configuration";
import { hintExtensionChanges, prepareVariant } from "../variants/records";
import { claimExtensionSchema, readExtensionSchema } from "./catalog";
import { resolveLookupValues } from "./lookups";
import { inScopeExtensionReference } from "./record-adapters";
import {
  readExtensionReferences,
  storedExtensionReferences,
  prepareReferenceWrite,
} from "./references";
import { referencePatch } from "./relation-fields";
import { scopedExtensionSchema } from "./scope";
import {
  extensionSource,
  requireExtensionSource,
  saveExtensionValues,
  storedExtensionValues,
} from "./values";
import { and, asc, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";

function projection(ctx: RepositoryContext, schema: ExtensionSchema, fieldIds?: string[]) {
  const definition = extensionDefinition(ctx.scope.organizationId, schema);
  const ids = fieldIds ?? Object.keys(definition.fields);
  if (new Set(ids).size !== ids.length)
    throw new ValidationError("Select each extension field once.");
  for (const id of ids) objectField(definition, id, "read");
  return { definition, ids };
}

async function hydrate(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  records: { entityId: string; version: number | null; values: RowValues | null }[],
  ids: string[],
) {
  const referenceIds = schema.fields
    .filter(({ definition }) => definition.type === "record" && ids.includes(definition.id))
    .map(({ definition }) => definition.id);
  const entityIds = records.map((record) => record.entityId);
  const references = await readExtensionReferences(ctx, schema, entityIds, referenceIds);
  const lookups = await resolveLookupValues(ctx, schema, entityIds, ids);
  return records.map((record) => {
    const values: RowCells = { ...lookups.get(record.entityId) };
    for (const id of ids) {
      if (referenceIds.includes(id)) {
        const cell = references.get(record.entityId)?.[id];
        if (cell?.length) values[id] = cell;
      } else if (record.values && Object.hasOwn(record.values, id)) {
        values[id] = record.values[id]!;
      }
    }
    return { entityId: record.entityId, version: record.version ?? 0, values };
  });
}

export async function readObjectExtensions(
  ctx: RepositoryContext,
  input: {
    objectKey: ExtensionObjectKey;
    entityId: string;
    fieldIds?: string[];
  },
) {
  const access = await ctx.requireAccess(input.entityId, "view", { type: input.objectKey });
  const schema = scopedExtensionSchema(
    await readExtensionSchema(ctx, input.objectKey),
    access.entity.accessEntityId,
  );
  const { ids } = projection(ctx, schema, input.fieldIds);
  const row = await storedExtensionValues(ctx, schema, input.entityId, ids);
  const [record] = await hydrate(
    ctx,
    schema,
    [row ?? { entityId: input.entityId, version: 0, values: {} }],
    ids,
  );
  return { ...record!, schemaVersion: schema.revision };
}

/** Internal metadata read: reuse an authorized schema, but authorize the record independently. */
export async function readScalarObjectExtensions(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
) {
  if (schema.organizationId !== ctx.scope.organizationId) throw new AccessDeniedError();
  const access = await ctx.requireAccess(entityId, "view", { type: schema.objectKey });
  const ids = scopedExtensionSchema(schema, access.entity.accessEntityId)
    .fields.filter(({ definition }) => isScalarField(definition))
    .map(({ definition }) => definition.id);
  const source = extensionSource(schema, ids);
  const [row] = await ctx.db
    .select({
      schemaVersion: sql<number>`coalesce(${objectExtensionSchemas.revision}, 0)`,
      version: source.version,
      values: source.values,
    })
    .from(entities)
    .leftJoin(
      objectExtensionSchemas,
      and(
        eq(objectExtensionSchemas.organizationId, entities.organizationId),
        eq(objectExtensionSchemas.objectKey, schema.objectKey),
      ),
    )
    .leftJoin(source.table, source.on)
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.entityId, entityId),
        eq(entities.entityType, schema.objectKey),
      ),
    );
  if (!row) throw new AccessDeniedError();
  if (row.schemaVersion !== schema.revision)
    throw new ConflictError("The extension schema changed. Read the record metadata again.");
  return { schemaVersion: row.schemaVersion, version: row.version ?? 0, values: row.values ?? {} };
}

/** Internal scalar query; reference predicates are deliberately unavailable. */
export async function queryObjectExtensions(
  ctx: RepositoryContext,
  input: {
    objectKey: ExtensionObjectKey;
    expectedSchemaVersion: number;
    fieldIds?: string[];
    filters?: ObjectPredicate[];
    sort?: { fieldId: string; direction: "asc" | "desc" } | null;
    afterEntityId?: string;
    limit?: number;
  },
) {
  // This query has no project scope. Do not expose project fields or allow predicates on them.
  const schema = scopedExtensionSchema(await readExtensionSchema(ctx, input.objectKey));
  if (schema.revision !== input.expectedSchemaVersion)
    throw new ConflictError("The extension schema changed. Reload it and try again.");
  const { definition, ids } = projection(ctx, schema, input.fieldIds);
  const limit = pageSize(input.limit);
  const after = entityCursor(input.afterEntityId);
  const compiled = compileObjectQuery(definition, {
    fieldIds: ids,
    filters: input.filters,
    sort: input.sort,
  });
  const source = extensionSource(schema, ids);
  const visible = and(
    eq(entities.organizationId, ctx.scope.organizationId),
    eq(entities.entityType, input.objectKey),
    isNull(entities.deletedAt),
    ctx.readable(entities.entityId, "view", input.objectKey),
    compiled.where,
  );
  let seek: SQL | undefined = after ? gt(entities.entityId, after) : undefined;
  if (after && input.sort) {
    const field = objectField(definition, input.sort.fieldId, "sort");
    const expression = field.binding.sort ?? field.binding.select;
    const [anchor] = await ctx.db
      .select({ value: sql`${expression}` })
      .from(entities)
      .leftJoin(source.table, source.on)
      .where(and(visible, eq(entities.entityId, after)));
    if (!anchor) throw new ValidationError("The extension query cursor is unavailable.");
    seek =
      anchor.value === null
        ? and(sql`${expression} IS NULL`, gt(entities.entityId, after))
        : or(
            input.sort.direction === "asc"
              ? sql`${expression} > ${anchor.value}`
              : sql`${expression} < ${anchor.value}`,
            and(
              sql`${expression} IS NOT DISTINCT FROM ${anchor.value}`,
              gt(entities.entityId, after),
            ),
            sql`${expression} IS NULL`,
          );
  }
  const rows = await ctx.db
    .select({
      entityId: entities.entityId,
      version: source.version,
      values: source.values,
    })
    .from(entities)
    .leftJoin(source.table, source.on)
    .where(and(visible, seek))
    .orderBy(
      ...(compiled.orderBy ? [compiled.orderBy, asc(entities.entityId)] : [asc(entities.entityId)]),
    )
    .limit(limit + 1);
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    schemaVersion: schema.revision,
    records: await hydrate(ctx, schema, page, ids),
    afterEntityId: more ? page.at(-1)!.entityId : null,
  };
}

export function patchObjectExtensions(
  ctx: RepositoryContext,
  input: {
    objectKey: ExtensionObjectKey;
    entityId: string;
    expectedSchemaVersion: number;
    expectedVersion: number;
    expectedValues?: Record<string, string[]>;
    set?: RowValues;
    clear?: string[];
  },
  options: { scalarOnly?: boolean; allowReferences?: boolean } = {},
) {
  return ctx.transaction(async (tx) => {
    const access = await tx.requireStructuralAccess(input.entityId, "edit", {
      type: input.objectKey,
    });
    requireOpenAccess(access);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)
      throw new ValidationError("Invalid extension record revision.");
    const schema = scopedExtensionSchema(
      await readExtensionSchema(tx, input.objectKey),
      access.entity.accessEntityId,
    );
    const definition = extensionDefinition(tx.scope.organizationId, schema);
    const scalarIds = schema.fields
      .filter(({ definition: field }) => isScalarField(field))
      .map(({ definition: field }) => field.id);
    const references = options.allowReferences
      ? referencePatch(schema, input, !!options.scalarOnly)
      : undefined;
    if (options.scalarOnly && !options.allowReferences)
      for (const id of [...Object.keys(input.set ?? {}), ...(input.clear ?? [])])
        if (!scalarIds.includes(id))
          throw new ValidationError(
            "Extensions accept only existing scalar field IDs. Use native fields for references and assignments.",
          );
    if (schema.revision !== input.expectedSchemaVersion)
      throw new ConflictError("The extension schema changed. Reload it and try again.");
    const current = await storedExtensionValues(tx, schema, input.entityId);
    if ((current?.version ?? 0) !== input.expectedVersion)
      throw new ConflictError("The extension values changed. Reload them and try again.");
    const before = {
      ...Object.fromEntries(
        Object.entries(current?.values ?? {}).filter(([id]) =>
          Object.hasOwn(definition.fields, id),
        ),
      ),
      ...(await storedExtensionReferences(tx, schema, input.entityId)),
    };
    const { values, changedFields } = extensionPatch(
      definition,
      before,
      input.set ?? {},
      input.clear ?? [],
    );
    const links = await prepareReferenceWrite(
      tx,
      schema,
      input.entityId,
      before,
      values,
      changedFields,
      references,
      input.expectedValues,
    );
    await claimExtensionSchema(tx, schema, input.expectedSchemaVersion);
    const checkSource = () =>
      requireExtensionSource(tx, schema, input.entityId, access.entity.accessEntityId);
    await checkSource();
    let variantChange: VariantChange | undefined;
    if (input.objectKey === "task") {
      const variant = await prepareVariant(tx, {
        scope: {
          objectKey: input.objectKey,
          scopeId: access.entity.accessEntityId,
        },
        entityId: input.entityId,
        creating: false,
        values,
        changedFieldIds: changedFields,
        nativeSelection: current?.status
          ? nativeTaskSelection(access.entity.accessEntityId, current.status)
          : undefined,
      });
      variantChange = variant?.change;
      await variant?.save();
    }
    const version = await saveExtensionValues(
      tx,
      schema,
      input.entityId,
      current,
      values,
      changedFields,
    );
    await links?.save();
    if (!changedFields.length) await links?.recheck();
    if (changedFields.length) {
      await tx.touch(input.entityId, []);
      const source = await checkSource();
      await links?.recheck();
      hintExtensionChanges(tx, schema, source, before, values, changedFields);
      await recordActivity(
        tx,
        {
          entityId: input.entityId,
          action: "updated",
          variantChange,
          changes: {
            before: Object.fromEntries(changedFields.map((id) => [id, before[id] ?? null])),
            after: Object.fromEntries(changedFields.map((id) => [id, values[id] ?? null])),
          },
        },
        access,
      );
    }
    // The relations endpoint returns its own visibility-filtered projection.
    if (options.allowReferences && !options.scalarOnly) {
      const values: RowCells = {};
      return { entityId: input.entityId, version, values, schemaVersion: schema.revision };
    }
    const [record] = await hydrate(
      tx,
      schema,
      [{ entityId: input.entityId, version, values }],
      options.scalarOnly ? scalarIds : schema.fields.map(({ definition: field }) => field.id),
    );
    return { ...record!, schemaVersion: schema.revision };
  });
}

/** Both ends are filtered here, so this can compose with the shared record graph. */
export function extensionBacklinks(ctx: RepositoryContext, referencedEntityId: string) {
  return ctx.transaction(async (tx) => {
    await tx.requireAccess(referencedEntityId, "view");
    return tx.db
      .selectDistinct({
        entityId: objectExtensionReferences.entityId,
        objectKey: objectExtensionReferences.objectKey,
        fieldId: objectExtensionReferences.fieldId,
      })
      .from(objectExtensionReferences)
      .where(
        and(
          eq(objectExtensionReferences.organizationId, tx.scope.organizationId),
          eq(objectExtensionReferences.referencedEntityId, referencedEntityId),
          inScopeExtensionReference,
          tx.readable(objectExtensionReferences.entityId),
        ),
      );
  });
}
