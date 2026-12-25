import { fieldDeletionPolicy, isScalarField } from "@substrate/contracts/objects/fields";

import type { ObjectIdentity } from "../../core/objects";
import type { ExtensionObjectKey, ExtensionSchema } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import type { DiscoveredObject, ObjectDiscoveryPage } from "./api";
import {
  authorizedObjectDefinition,
  authorizeObjectDefinitions,
  resolveNativeDefinitions,
} from "./definitions";
import { nativeObjectDefinition, nativeObjectDefinitions } from "./native";
import type { VariantScope } from "./variants/catalog";

function describe({
  definition,
  name,
  revision,
  extensionRevision,
}: Awaited<ReturnType<typeof authorizedObjectDefinition>>): DiscoveredObject {
  return {
    identity: definition.identity,
    name,
    revision,
    extensionRevision,
    primaryFieldId: definition.primaryFieldId,
    fields: Object.entries(definition.fields).map(([id, field]) => {
      const reference = field.reference;
      return {
        id,
        owner: field.owner,
        label: field.label,
        type: field.type,
        cardinality: field.cardinality,
        operations: field.operations.filter(
          (operation) => operation !== "write" || !field.protected,
        ),
        operators: field.operators,
        protected: field.protected ?? false,
        ...fieldDeletionPolicy(definition, id),
        // Fail closed for retired exact-table targets rather than broadening their relationship.
        reference:
          reference?.target.type === "table"
            ? { inverse: reference.inverse, target: { type: "unavailable" } }
            : reference,
      };
    }),
  };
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
  return resolved.map((entry) => ({
    object: describe(entry),
    extensionSchema: entry.extensionSchema,
    extensions: scalarExtensionMetadata(entry.extensionSchema),
    variantsConfigured: entry.variantsConfigured,
  }));
}

/** For the existing human/interface or agent context. This returns no record values or SQL bindings. */
export function objectsRepository(ctx: RepositoryContext) {
  return {
    async discover(): Promise<ObjectDiscoveryPage> {
      const enabled = await authorizeObjectDefinitions(ctx);
      const resolved = await resolveNativeDefinitions(
        ctx,
        nativeObjectDefinitions(ctx.scope.organizationId, enabled),
      );
      return { builtins: resolved.map(describe) };
    },

    async get(identity: ObjectIdentity): Promise<DiscoveredObject> {
      return describe(await authorizedObjectDefinition(ctx, identity));
    },

    async getWithVariantConfiguration(identity: ObjectIdentity) {
      const resolved = await authorizedObjectDefinition(ctx, identity);
      return { object: describe(resolved), variantsConfigured: resolved.variantsConfigured };
    },

    /** Safe discovery and scalar schema from one authorized catalog snapshot. */
    async getWithScalarExtensions(key: ExtensionObjectKey) {
      const result = await authorizedObjectDefinition(ctx, { kind: "builtin", key });
      return {
        object: describe(result),
        extensions: scalarExtensionMetadata(result.extensionSchema),
      };
    },
  };
}
