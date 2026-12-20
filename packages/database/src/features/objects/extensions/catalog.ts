import { requiredAppsForEntityType } from "@substrate/contracts/apps";

import { requireAppsEnabled } from "../../../core/apps/access";
import {
  parseExtensionFields,
  requireExtensionObject,
  validateExtensionRefresh,
  type ExtensionObjectKey,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";
import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
} from "../../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../../core/objects/extensions/types";
import type { RepositoryContext } from "../../../core/repository-context";
import { ConflictError, ValidationError } from "../../../errors";
import { prepareExtensionReferenceRefresh } from "./targets";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

export const schemaScope = (ctx: RepositoryContext, key: ExtensionObjectKey) =>
  and(
    eq(objectExtensionSchemas.organizationId, ctx.scope.organizationId),
    eq(objectExtensionSchemas.objectKey, key),
  );
export const fieldScope = (ctx: RepositoryContext, key: ExtensionObjectKey) =>
  and(
    eq(objectExtensionFields.organizationId, ctx.scope.organizationId),
    eq(objectExtensionFields.objectKey, key),
  );

/** Internal catalog loader. Callers authorize the requested objects before loading. */
export async function loadExtensionSchemas(
  ctx: RepositoryContext,
  keys: readonly ExtensionObjectKey[],
) {
  const schemas = new Map<string, ExtensionSchema>();
  for (const objectKey of keys) {
    requireExtensionObject(objectKey);
    schemas.set(objectKey, {
      organizationId: ctx.scope.organizationId,
      objectKey,
      revision: 0,
      writeRevision: 0,
      fields: [],
    });
  }
  if (!keys.length) return schemas;
  // One statement keeps the revision and its fields in the same database snapshot.
  const rows = await ctx.db
    .select({
      objectKey: objectExtensionSchemas.objectKey,
      revision: objectExtensionSchemas.revision,
      writeRevision: objectExtensionSchemas.writeRevision,
      owner: objectExtensionFields.owner,
      definition: objectExtensionFields.definition,
    })
    .from(objectExtensionSchemas)
    .leftJoin(
      objectExtensionFields,
      and(
        eq(objectExtensionFields.organizationId, objectExtensionSchemas.organizationId),
        eq(objectExtensionFields.objectKey, objectExtensionSchemas.objectKey),
      ),
    )
    .where(
      and(
        eq(objectExtensionSchemas.organizationId, ctx.scope.organizationId),
        inArray(objectExtensionSchemas.objectKey, [...keys]),
      ),
    )
    .orderBy(asc(objectExtensionSchemas.objectKey), asc(objectExtensionFields.fieldId));
  for (const row of rows) {
    const schema = schemas.get(row.objectKey)!;
    schema.revision = row.revision;
    schema.writeRevision = row.writeRevision;
    if (row.owner !== null && row.definition !== null)
      schema.fields.push({ owner: row.owner, definition: row.definition });
  }
  return schemas;
}

export async function readExtensionSchema(
  ctx: RepositoryContext,
  objectKey: ExtensionObjectKey,
): Promise<ExtensionSchema> {
  requireExtensionObject(objectKey);
  await ctx.requireActiveActor();
  await requireAppsEnabled(ctx, requiredAppsForEntityType(objectKey));
  return (await loadExtensionSchemas(ctx, [objectKey])).get(objectKey)!;
}

export async function claimExtensionSchema(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  expectedSchemaVersion: number,
) {
  if (schema.revision !== expectedSchemaVersion || schema.revision === 0)
    throw new ConflictError("The extension schema changed. Reload it and try again.");
  const [claimed] = await ctx.db
    .update(objectExtensionSchemas)
    .set({ writeRevision: sql`${objectExtensionSchemas.writeRevision} + 1` })
    .where(
      and(
        schemaScope(ctx, schema.objectKey),
        eq(objectExtensionSchemas.revision, expectedSchemaVersion),
        eq(objectExtensionSchemas.writeRevision, schema.writeRevision),
      ),
    )
    .returning({ revision: objectExtensionSchemas.revision });
  if (!claimed) throw new ConflictError("The extension schema changed. Try again.");
}

/** Trusted internal entry point. No HTTP or agent-tool contract exposes schema provisioning. */
export function provisionExtensionFields(
  ctx: RepositoryContext,
  input: {
    objectKey: ExtensionObjectKey;
    owner: string;
    expectedSchemaVersion: number;
    fields: ExtensionColumn[];
  },
) {
  return ctx.transaction(async (tx) => {
    await tx.requireOrganizationAdmin({ human: true });
    requireExtensionObject(input.objectKey);
    if (!input.owner.trim() || input.owner.length > 100)
      throw new ValidationError("Invalid extension owner.");
    const fields = parseExtensionFields(input.fields);
    let schema = await readExtensionSchema(tx, input.objectKey);
    if (schema.revision !== input.expectedSchemaVersion)
      throw new ConflictError("The extension schema changed. Reload it and try again.");
    if (schema.revision === 0) {
      const [created] = await tx.db
        .insert(objectExtensionSchemas)
        .values({ organizationId: tx.scope.organizationId, objectKey: input.objectKey })
        .onConflictDoNothing()
        .returning();
      if (!created) throw new ConflictError("The extension schema changed. Try again.");
      schema = { ...schema, revision: 1 };
    } else {
      validateExtensionRefresh(schema.fields, input.owner, fields);
      await claimExtensionSchema(tx, schema, input.expectedSchemaVersion);
      await tx.db
        .update(objectExtensionSchemas)
        .set({ revision: sql`${objectExtensionSchemas.revision} + 1` })
        .where(schemaScope(tx, input.objectKey));
    }
    if (schema.fields.filter((field) => field.owner !== input.owner).length + fields.length > 50)
      throw new ValidationError("An object may have at most 50 extension fields.");
    const rebound = await prepareExtensionReferenceRefresh(tx, schema, fields);
    if (fields.length)
      await tx.db
        .insert(objectExtensionFields)
        .values(
          fields.map((definition) => ({
            organizationId: tx.scope.organizationId,
            objectKey: input.objectKey,
            fieldId: definition.id,
            owner: input.owner,
            definition,
          })),
        )
        .onConflictDoUpdate({
          target: [
            objectExtensionFields.organizationId,
            objectExtensionFields.objectKey,
            objectExtensionFields.fieldId,
          ],
          set: { definition: sql`excluded.definition` },
        });
    if (rebound.length) await tx.db.insert(objectExtensionReferences).values(rebound);
    return readExtensionSchema(tx, input.objectKey);
  });
}
