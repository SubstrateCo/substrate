import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { fieldAvailabilityObject, isScalarField } from "@substrate/contracts/objects/fields";

import { requireAppsEnabled } from "../../../core/apps/access";
import { requireOpenAccess } from "../../../core/entities/archive";
import type { DatabaseExecutor } from "../../../core/executor";
import {
  activeExtensionSchema,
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
import { withWorkspaceDdlTimeouts } from "../../../core/objects/storage/migrations/apply";
import { isWorkspaceObject } from "../../../core/objects/storage/migrations/plan";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import type { VariantScope } from "../variants/catalog";
import { objectVariantCatalogs } from "../variants/schema";
import { validateLookupDefinitions } from "./lookup-definitions";
import { prepareExtensionReferenceRefresh } from "./targets";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

const schemaScope = (ctx: RepositoryContext, key: ExtensionObjectKey) =>
  and(
    eq(objectExtensionSchemas.organizationId, ctx.scope.organizationId),
    eq(objectExtensionSchemas.objectKey, key),
  );

/** Internal catalog loader. Callers authorize the requested objects before loading. */
export async function loadExtensionSchemas(
  ctx: RepositoryContext,
  keys: readonly ExtensionObjectKey[],
  variantScope?: VariantScope,
) {
  const schemas = new Map<string, ExtensionSchema & { variantsConfigured?: boolean }>();
  for (const objectKey of keys) {
    requireExtensionObject(objectKey);
    schemas.set(objectKey, {
      organizationId: ctx.scope.organizationId,
      objectKey,
      revision: 0,
      writeRevision: 0,
      retiredFieldIds: [],
      fields: [],
    });
  }
  if (!keys.length) return schemas;
  // One statement keeps the revision and its fields in the same database snapshot.
  const requestedKey = sql<string>`metadata_object_keys.key`;
  const query = ctx.db
    .select({
      objectKey: variantScope ? requestedKey : objectExtensionSchemas.objectKey,
      revision: variantScope
        ? sql<number>`coalesce(${objectExtensionSchemas.revision}, 0)`
        : objectExtensionSchemas.revision,
      writeRevision: variantScope
        ? sql<number>`coalesce(${objectExtensionSchemas.writeRevision}, 0)`
        : objectExtensionSchemas.writeRevision,
      owner: objectExtensionFields.owner,
      retiredFieldIds: objectExtensionSchemas.retiredFieldIds,
      definition: objectExtensionFields.definition,
      ...(variantScope && {
        variantsConfigured: sql<boolean>`exists (
          SELECT 1 FROM ${objectVariantCatalogs}
          WHERE ${objectVariantCatalogs.organizationId} = ${ctx.scope.organizationId}
            AND ${objectVariantCatalogs.objectKey} = ${variantScope.objectKey}
            AND ${objectVariantCatalogs.scopeId} = ${variantScope.scopeId}
        )`,
      }),
    })
    .from(objectExtensionSchemas)
    .leftJoin(
      objectExtensionFields,
      and(
        eq(objectExtensionFields.organizationId, objectExtensionSchemas.organizationId),
        eq(objectExtensionFields.objectKey, objectExtensionSchemas.objectKey),
      ),
    )
    .$dynamic();
  // Retain a row for the flag even when this object has no extension schema yet.
  if (variantScope)
    query.rightJoin(
      sql`(values ${sql.join(
        keys.map((key) => sql`(${key}::entity_type)`),
        sql`, `,
      )})
        as metadata_object_keys(key)`,
      and(
        eq(objectExtensionSchemas.organizationId, ctx.scope.organizationId),
        eq(objectExtensionSchemas.objectKey, requestedKey),
      ),
    );
  else
    query.where(
      and(
        eq(objectExtensionSchemas.organizationId, ctx.scope.organizationId),
        inArray(objectExtensionSchemas.objectKey, [...keys]),
      ),
    );
  const rows = await query.orderBy(
    asc(objectExtensionSchemas.objectKey),
    asc(objectExtensionFields.fieldId),
  );
  for (const row of rows) {
    const schema = schemas.get(row.objectKey)!;
    schema.revision = row.revision;
    schema.writeRevision = row.writeRevision;
    if (row.revision > 0) schema.retiredFieldIds = row.retiredFieldIds;
    if (variantScope) schema.variantsConfigured = row.variantsConfigured ?? false;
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
  await updateClaimedSchema(ctx, schema);
}

async function updateClaimedSchema(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  advanceRevision = false,
) {
  const [claimed] = await ctx.db
    .update(objectExtensionSchemas)
    .set({
      writeRevision: sql`${objectExtensionSchemas.writeRevision} + 1`,
      revision: advanceRevision ? sql`${objectExtensionSchemas.revision} + 1` : undefined,
    })
    .where(
      and(
        schemaScope(ctx, schema.objectKey),
        eq(objectExtensionSchemas.revision, schema.revision),
        eq(objectExtensionSchemas.writeRevision, schema.writeRevision),
      ),
    )
    .returning({ revision: objectExtensionSchemas.revision });
  if (!claimed) throw new ConflictError("The extension schema changed. Try again.");
}

/** Serialize new and resumed watches with retirement, even before the first catalog row. */
export async function claimWatchedFields(
  db: DatabaseExecutor,
  organizationId: string,
  definitionId: string,
  fieldIds: string[],
) {
  const key = fieldAvailabilityObject.safeParse(definitionId);
  if (!key.success || !fieldIds.length) return;
  const [claimed] = await db
    .insert(objectExtensionSchemas)
    .values({ organizationId, objectKey: key.data })
    .onConflictDoUpdate({
      target: [objectExtensionSchemas.organizationId, objectExtensionSchemas.objectKey],
      set: { writeRevision: sql`${objectExtensionSchemas.writeRevision} + 1` },
    })
    .returning({ retired: objectExtensionSchemas.retiredFieldIds });
  if (!claimed || fieldIds.some((id) => claimed.retired.includes(id)))
    throw new ConflictError("A watched field is retired. Reload the object definition.");
}

type ProvisionExtensionFieldsInput = {
  objectKey: ExtensionObjectKey;
  owner: string;
  expectedSchemaVersion: number;
  fields: ExtensionColumn[];
};

/** Trusted internal entry point. No HTTP or agent-tool contract exposes schema provisioning. */
export function provisionExtensionFields(
  ctx: RepositoryContext,
  input: ProvisionExtensionFieldsInput,
) {
  return provisionFields(ctx, input);
}

/** Internal project configuration path; preserves both project and workspace management rights. */
export async function provisionAgentProjectTaskFields(
  ctx: RepositoryContext,
  projectEntityId: string,
  input: { expectedSchemaVersion: number; fields: ExtensionColumn[] },
) {
  return ctx.transaction(async (tx) => {
    const actor = await tx.requireActiveActor();
    if (actor.type !== "agent") throw new AccessDeniedError();
    const access = await tx.requireAccess(projectEntityId, "owner", { type: "project" });
    requireOpenAccess(access);
    await tx.claimRoot(access);
    return provisionFields(
      tx,
      {
        ...input,
        objectKey: "task",
        owner: `project-task:${projectEntityId}`,
      },
      true,
    );
  });
}

function provisionFields(
  ctx: RepositoryContext,
  input: ProvisionExtensionFieldsInput,
  agent = false,
) {
  return ctx.transaction(async (tx) => {
    await tx.requireOrganizationAdmin({ human: !agent });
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
      if (fields.some((field) => schema.retiredFieldIds.includes(field.id)))
        throw new ConflictError("Restore retired fields before editing them.");
      validateExtensionRefresh(activeExtensionSchema(schema).fields, input.owner, fields);
      await updateClaimedSchema(tx, schema, true);
    }
    const savedIds = new Set(schema.fields.map((field) => field.definition.id));
    const addsColumns =
      isWorkspaceObject(input.objectKey) &&
      fields.some((field) => isScalarField(field) && !savedIds.has(field.id));
    for (const field of fields) savedIds.add(field.id);
    if (savedIds.size > 50)
      throw new ValidationError("An object may have at most 50 extension fields.");
    await validateLookupDefinitions(tx, schema, input.owner, fields);
    const rebound = await prepareExtensionReferenceRefresh(tx, schema, fields);
    if (fields.length) {
      const write = () =>
        tx.db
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
      if (addsColumns) await withWorkspaceDdlTimeouts(tx.db, write);
      else await write();
    }
    if (rebound.length) await tx.db.insert(objectExtensionReferences).values(rebound);
    return readExtensionSchema(tx, input.objectKey);
  });
}
