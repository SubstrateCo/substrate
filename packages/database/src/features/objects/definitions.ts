import type { TableColumn } from "@substrate/contracts/tables/input";

import { enabledApps } from "../../core/apps/access";
import { entities } from "../../core/entities/schema";
import type { ObjectDefinition, ObjectIdentity } from "../../core/objects";
import {
  extensionObjectKeys,
  mergeObjectExtensions,
  requireExtensionObject,
  type ExtensionSchema,
} from "../../core/objects/extensions/definition";
import {
  objectExtensionFields,
  objectExtensionSchemas,
} from "../../core/objects/extensions/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { resolveDefinition } from "../tables/query/query";
import { dataTables, tableColumns } from "../tables/schema";
import { nativeObjectDefinition } from "./native";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

export async function authorizeObjectDefinitions(ctx: RepositoryContext) {
  const [, enabled] = await Promise.all([ctx.requireActiveActor(), enabledApps(ctx)]);
  return enabled;
}

/** Keep native and workspace revisions separate, with one catalog snapshot for the batch. */
export async function resolveNativeDefinitions(
  ctx: RepositoryContext,
  definitions: readonly ObjectDefinition[],
) {
  const keys = extensionObjectKeys.filter((key) =>
    definitions.some(
      (definition) => definition.identity.kind === "builtin" && definition.identity.key === key,
    ),
  );
  const schemas = new Map<string, ExtensionSchema>();
  if (keys.length) {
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
          inArray(objectExtensionSchemas.objectKey, keys),
        ),
      )
      .orderBy(asc(objectExtensionSchemas.objectKey), asc(objectExtensionFields.fieldId));
    for (const row of rows) {
      const key = row.objectKey;
      requireExtensionObject(key);
      let schema = schemas.get(key);
      if (!schema) {
        schema = {
          organizationId: ctx.scope.organizationId,
          objectKey: key,
          revision: row.revision,
          writeRevision: row.writeRevision,
          fields: [],
        };
        schemas.set(key, schema);
      }
      if (row.owner !== null && row.definition !== null)
        schema.fields.push({ owner: row.owner, definition: row.definition });
    }
  }
  return definitions.map((native) => {
    const key = native.identity.kind === "builtin" ? native.identity.key : "";
    const schema = schemas.get(key);
    return {
      definition: schema ? mergeObjectExtensions(native, schema) : native,
      name: key,
      revision: native.revision,
      extensionRevision: schema?.revision ?? 0,
      extensionSchema: schema,
    };
  });
}

export function resolveTableDefinition(
  ctx: RepositoryContext,
  table: {
    entityId: string;
    name: string;
    schemaVersion: number;
    primaryColumnId: string | null;
    columns: { definition: TableColumn; targetTableId: string | null }[];
  },
) {
  return resolveDefinition(
    table.columns.map((field) => field.definition),
    table.schemaVersion,
    ctx.scope,
    table.entityId,
    table.primaryColumnId,
    new Map(table.columns.map((field) => [field.definition.id, field.targetTableId])),
  );
}

export function objectTableSelection(ctx: RepositoryContext) {
  return ctx.db
    .select({
      entityId: dataTables.entityId,
      name: entities.title,
      schemaVersion: dataTables.schemaVersion,
      primaryColumnId: dataTables.primaryColumnId,
      // Catalog fields and revision share one snapshot. The indexed lookup runs only for the page.
      columns: sql<{ definition: TableColumn; targetTableId: string | null }[]>`coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'definition', ${tableColumns.definition},
          'targetTableId', ${tableColumns.referenceTargetTableId}
        ) ORDER BY ${tableColumns.position})
        FROM ${tableColumns}
        WHERE ${tableColumns.organizationId} = ${dataTables.organizationId}
          AND ${tableColumns.tableEntityId} = ${dataTables.entityId}
      ), '[]'::jsonb)`,
    })
    .from(dataTables)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, dataTables.organizationId),
        eq(entities.entityId, dataTables.entityId),
      ),
    )
    .$dynamic();
}

/** Server-only definition with trusted codecs and bindings; discovery separately redacts targets. */
export async function authorizedObjectDefinition(ctx: RepositoryContext, identity: ObjectIdentity) {
  const enabled = await authorizeObjectDefinitions(ctx);
  if (identity.kind === "builtin") {
    const native = nativeObjectDefinition(ctx.scope.organizationId, identity.key, enabled);
    if (!native) throw new AccessDeniedError();
    return { ...(await resolveNativeDefinitions(ctx, [native]))[0]!, references: undefined };
  }
  if (!enabled.includes("tables")) throw new AccessDeniedError();
  const [table] = await objectTableSelection(ctx).where(
    and(
      eq(dataTables.organizationId, ctx.scope.organizationId),
      eq(dataTables.entityId, identity.tableId),
      ctx.readable(dataTables.entityId, "view", "table"),
    ),
  );
  if (!table) throw new AccessDeniedError();
  const definition = resolveTableDefinition(ctx, table);
  return {
    definition,
    references: definition.references,
    name: table.name,
    revision: table.schemaVersion,
    extensionRevision: 0,
  };
}
