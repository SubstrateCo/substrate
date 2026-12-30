import type { TableColumn } from "@substrate/contracts/tables/input";

import { enabledApps } from "../../core/apps/access";
import { entities } from "../../core/entities/schema";
import type { ObjectDefinition, ObjectIdentity } from "../../core/objects";
import {
  extensionObjectKeys,
  mergeObjectExtensions,
} from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { resolveDefinition } from "../tables/query/query";
import { dataTables, tableColumns } from "../tables/schema";
import type { DiscoveredField } from "./api";
import { loadExtensionSchemas } from "./extensions/catalog";
import { visibleLookupSchema } from "./extensions/lookup-definitions";
import { scopedExtensionSchema } from "./extensions/scope";
import { nativeObjectDefinition } from "./native";
import type { VariantScope } from "./variants/catalog";
import { objectVariantCatalogs } from "./variants/schema";
import { and, eq, sql } from "drizzle-orm";

export function isTableLookupField(
  field: Pick<DiscoveredField, "operations" | "reference" | "type">,
) {
  return (
    field.operations.includes("read") &&
    !field.reference &&
    [
      "text",
      "string",
      "number",
      "checkbox",
      "boolean",
      "date",
      "datetime",
      "select",
      "multi_select",
      "url",
    ].includes(field.type)
  );
}

export async function authorizeObjectDefinitions(ctx: RepositoryContext) {
  const [, enabled] = await Promise.all([ctx.requireActiveActor(), enabledApps(ctx)]);
  return enabled;
}

/** Keep native and workspace revisions separate, with one catalog snapshot for the batch. */
export async function resolveNativeDefinitions(
  ctx: RepositoryContext,
  definitions: readonly ObjectDefinition[],
  variantScope?: VariantScope,
) {
  const keys = extensionObjectKeys.filter((key) =>
    definitions.some(
      (definition) => definition.identity.kind === "builtin" && definition.identity.key === key,
    ),
  );
  const schemas = await loadExtensionSchemas(ctx, keys, variantScope);
  return Promise.all(
    definitions.map(async (native) => {
      const key = native.identity.kind === "builtin" ? native.identity.key : "";
      const loaded = schemas.get(key);
      const schema = loaded
        ? await visibleLookupSchema(
            ctx,
            scopedExtensionSchema(
              loaded,
              variantScope?.objectKey === "task" ? variantScope.scopeId : undefined,
            ),
          )
        : undefined;
      return {
        definition: schema ? mergeObjectExtensions(native, schema) : native,
        name: key,
        revision: native.revision,
        extensionRevision: schema?.revision ?? 0,
        extensionSchema: schema,
        variantsConfigured: schema?.variantsConfigured ?? false,
      };
    }),
  );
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

export function objectTableSelection(ctx: RepositoryContext, includeVariantConfiguration = false) {
  return ctx.db
    .select({
      entityId: dataTables.entityId,
      name: entities.title,
      description: dataTables.description,
      aliases: dataTables.aliases,
      terms: dataTables.terms,
      rules: dataTables.rules,
      actions: dataTables.actions,
      schemaVersion: dataTables.schemaVersion,
      primaryColumnId: dataTables.primaryColumnId,
      ...(includeVariantConfiguration && {
        variantsConfigured: sql<boolean>`exists (
          SELECT 1 FROM ${objectVariantCatalogs}
          WHERE ${objectVariantCatalogs.organizationId} = ${dataTables.organizationId}
            AND ${objectVariantCatalogs.objectKey} = 'table_row'
            AND ${objectVariantCatalogs.scopeId} = ${dataTables.entityId}
        )`,
      }),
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
export async function authorizedObjectDefinition(
  ctx: RepositoryContext,
  identity: ObjectIdentity,
  includeVariantConfiguration = false,
) {
  const enabled = await authorizeObjectDefinitions(ctx);
  if (identity.kind === "builtin") {
    const native = nativeObjectDefinition(ctx.scope.organizationId, identity.key, enabled);
    if (!native) throw new AccessDeniedError();
    return { ...(await resolveNativeDefinitions(ctx, [native]))[0]!, references: undefined };
  }
  if (!enabled.includes("tables")) throw new AccessDeniedError();
  const [table] = await objectTableSelection(ctx, includeVariantConfiguration).where(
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
    description: table.description,
    aliases: table.aliases,
    terms: table.terms,
    rules: table.rules,
    actions: table.actions,
    variantsConfigured: table.variantsConfigured ?? false,
  };
}
