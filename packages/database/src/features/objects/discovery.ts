import { fieldDeletionPolicy, isScalarField } from "@substrate/contracts/objects/fields";
import type { CreateTable, TableColumn } from "@substrate/contracts/tables/input";

import { entities } from "../../core/entities/schema";
import type { ObjectDefinition, ObjectIdentity, ObjectReference } from "../../core/objects";
import type { ExtensionObjectKey, ExtensionSchema } from "../../core/objects/extensions/definition";
import { entityCursor, pageSize, type RepositoryContext } from "../../core/repository-context";
import { dataTables } from "../tables/schema";
import type { DiscoveredField, DiscoveredObject, ObjectDiscoveryPage } from "./api";
import {
  authorizedObjectDefinition,
  authorizeObjectDefinitions,
  objectTableSelection,
  resolveNativeDefinitions,
  resolveTableDefinition,
} from "./definitions";
import { nativeObjectDefinition, nativeObjectDefinitions } from "./native";
import type { VariantScope } from "./variants/catalog";
import { and, asc, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";

function describe(
  definition: ObjectDefinition,
  name: string,
  extensionRevision = 0,
  references: ReadonlyMap<string, ObjectReference> = new Map<string, ObjectReference>(),
): DiscoveredObject {
  return {
    identity: definition.identity,
    name,
    revision: definition.revision,
    extensionRevision,
    primaryFieldId: definition.primaryFieldId,
    fields: Object.entries(definition.fields).map(([id, field]) => ({
      id,
      owner: field.owner,
      label: field.label,
      description: field.description,
      type: field.type,
      cardinality: field.cardinality,
      operations: field.operations.filter((operation) => operation !== "write" || !field.protected),
      operators: field.operators,
      protected: field.protected ?? false,
      ...fieldDeletionPolicy(definition, id),
      reference: references.get(id) ?? field.reference,
    })),
  };
}

async function describeNative(ctx: RepositoryContext, definitions: readonly ObjectDefinition[]) {
  return (await resolveNativeDefinitions(ctx, definitions)).map(
    ({ definition, name, revision, extensionRevision }) => ({
      ...describe(definition, name, extensionRevision),
      revision,
    }),
  );
}

function describeTables(
  ctx: RepositoryContext,
  tables: ({
    entityId: string;
    name: string;
    schemaVersion: number;
    primaryColumnId: string | null;
    columns: { definition: TableColumn; targetTableId: string | null }[];
  } & Partial<Pick<CreateTable, "description" | "aliases" | "terms" | "rules" | "actions">>)[],
) {
  return tables.map((table) => {
    const definition = resolveTableDefinition(ctx, table);
    const object = describe(definition, table.name, 0, definition.references);
    return {
      ...object,
      description: table.description,
      aliases: table.aliases,
      terms: table.terms,
      rules: table.rules,
      actions: table.actions,
    };
  });
}

/** Redact hidden exact targets, never reinterpret them as a broad table_row relationship. */
async function readableTargets(ctx: RepositoryContext, objects: readonly DiscoveredObject[]) {
  const targetIds = [
    ...new Set(
      objects.flatMap((object) =>
        object.fields.flatMap((field) =>
          field.reference?.target.type === "table" ? [field.reference.target.tableId] : [],
        ),
      ),
    ),
  ];
  if (!targetIds.length) return objects;
  const visible = await ctx.db
    .select({ id: dataTables.entityId })
    .from(dataTables)
    .where(
      and(
        eq(dataTables.organizationId, ctx.scope.organizationId),
        inArray(dataTables.entityId, targetIds),
        ctx.readable(dataTables.entityId, "view", "table"),
      ),
    );
  const readable = new Set(visible.map((table) => table.id));
  return objects.map((object) => ({
    ...object,
    fields: object.fields.map((field): DiscoveredField => {
      const reference = field.reference;
      if (reference?.target.type !== "table" || readable.has(reference.target.tableId))
        return field;
      return {
        ...field,
        reference: {
          inverse: reference.inverse,
          inverseName: reference.inverseName,
          target: { type: "unavailable" },
        },
      };
    }),
  }));
}

function scalarExtensionMetadata(schema: ExtensionSchema | undefined) {
  return {
    schemaVersion: schema?.revision ?? 0,
    fields: (schema?.fields ?? []).map((field) => field.definition).filter(isScalarField),
  };
}

/** Internal batch for record metadata; catalog authorization never grants record access. */
export async function readNativeMetadata(
  ctx: RepositoryContext,
  keys: readonly string[],
  variantScope?: VariantScope,
) {
  const enabled = await authorizeObjectDefinitions(ctx);
  const definitions = [...new Set(keys)].flatMap((key) => {
    const definition = nativeObjectDefinition(ctx.scope.organizationId, key, enabled);
    return definition ? [definition] : [];
  });
  const resolved = await resolveNativeDefinitions(ctx, definitions, variantScope);
  const objects = await readableTargets(
    ctx,
    resolved.map(({ definition, name, revision, extensionRevision }) => ({
      ...describe(definition, name, extensionRevision),
      revision,
    })),
  );
  return resolved.map((entry, index) => ({
    object: objects[index]!,
    extensionSchema: entry.extensionSchema,
    extensions: scalarExtensionMetadata(entry.extensionSchema),
    variantsConfigured: entry.variantsConfigured,
  }));
}

/** For the existing human/interface or agent context. This returns no record values or SQL bindings. */
export function objectsRepository(ctx: RepositoryContext) {
  async function read(identity: ObjectIdentity, includeVariantConfiguration = false) {
    const resolved = await authorizedObjectDefinition(ctx, identity, includeVariantConfiguration);
    const { definition, name, revision, extensionRevision, references } = resolved;
    const metadata =
      "description" in resolved
        ? {
            description: resolved.description,
            aliases: resolved.aliases,
            terms: resolved.terms,
            rules: resolved.rules,
            actions: resolved.actions,
          }
        : {};
    const [object] = await readableTargets(ctx, [
      { ...describe(definition, name, extensionRevision, references), ...metadata, revision },
    ]);
    return {
      object: object!,
      extensionSchema: "extensionSchema" in resolved ? resolved.extensionSchema : undefined,
      variantsConfigured: resolved.variantsConfigured,
    };
  }
  return {
    async discover(
      input: { query?: string; afterTableId?: string; limit?: number } = {},
    ): Promise<ObjectDiscoveryPage> {
      const after = entityCursor(input.afterTableId);
      const limit = pageSize(input.limit);
      const query = input.query?.trim().toLowerCase();
      const pattern = query ? `%${query.replace(/[\\%_]/g, "\\$&")}%` : undefined;
      const enabled = await authorizeObjectDefinitions(ctx);
      const [builtins, rows] = await Promise.all([
        describeNative(ctx, nativeObjectDefinitions(ctx.scope.organizationId, enabled)),
        enabled.includes("tables")
          ? objectTableSelection(ctx)
              .where(
                and(
                  eq(dataTables.organizationId, ctx.scope.organizationId),
                  ctx.readable(dataTables.entityId, "view", "table"),
                  pattern
                    ? or(
                        ilike(entities.title, pattern),
                        sql`exists (select 1 from jsonb_array_elements_text(${dataTables.aliases}) alias(value)
                          where alias.value ilike ${pattern})`,
                        sql`exists (select 1 from jsonb_array_elements(${dataTables.terms}) term(value)
                          where term.value->>'name' ilike ${pattern}
                            or term.value->>'definition' ilike ${pattern})`,
                      )
                    : undefined,
                  after ? gt(dataTables.entityId, after) : undefined,
                ),
              )
              .orderBy(asc(dataTables.entityId))
              .limit(limit + 1)
          : Promise.resolve([]),
      ]);
      const page = rows.slice(0, limit);
      const tables = describeTables(ctx, page);
      const visible = await readableTargets(ctx, [...builtins, ...tables]);
      return {
        builtins: visible
          .slice(0, builtins.length)
          .filter(
            (object) =>
              !query ||
              [
                object.name,
                ...(object.aliases ?? []),
                ...(object.terms ?? []).flatMap((term) => [term.name, term.definition]),
              ].some((value) => value.toLowerCase().includes(query)),
          ),
        tables: visible.slice(builtins.length),
        afterTableId: rows.length > limit ? page.at(-1)!.entityId : null,
      };
    },

    async get(identity: ObjectIdentity): Promise<DiscoveredObject> {
      return (await read(identity)).object;
    },

    async getWithVariantConfiguration(identity: ObjectIdentity) {
      const { object, variantsConfigured } = await read(identity, true);
      return { object, variantsConfigured };
    },

    /** Safe discovery and scalar schema from one authorized catalog snapshot. */
    async getWithScalarExtensions(key: ExtensionObjectKey) {
      const result = await read({ kind: "builtin", key });
      return {
        object: result.object,
        extensions: scalarExtensionMetadata(result.extensionSchema),
      };
    },
  };
}
