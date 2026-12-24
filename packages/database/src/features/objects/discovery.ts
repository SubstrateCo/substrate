import { fieldDeletionPolicy } from "@substrate/contracts/objects/fields";

import type { ObjectDefinition, ObjectIdentity, ObjectReference } from "../../core/objects";
import type { ExtensionObjectKey, ExtensionSchema } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import type { DiscoveredField, DiscoveredObject, ObjectDiscoveryPage } from "./api";
import {
  authorizedObjectDefinition,
  authorizeObjectDefinitions,
  resolveNativeDefinitions,
} from "./definitions";
import { nativeObjectDefinition, nativeObjectDefinitions } from "./native";
import type { VariantScope } from "./variants/catalog";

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

/** Fail closed for retired exact-table targets rather than broadening their relationship. */
async function readableTargets(ctx: RepositoryContext, objects: readonly DiscoveredObject[]) {
  return objects.map((object) => ({
    ...object,
    fields: object.fields.map((field): DiscoveredField => {
      const reference = field.reference;
      if (reference?.target.type !== "table") return field;
      return {
        ...field,
        reference: { inverse: reference.inverse, target: { type: "unavailable" } },
      };
    }),
  }));
}

function scalarExtensionMetadata(schema: ExtensionSchema | undefined) {
  return {
    schemaVersion: schema?.revision ?? 0,
    fields: (schema?.fields ?? [])
      .map((field) => field.definition)
      .filter((field) => field.type !== "record" && field.type !== "actor"),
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
  async function read(identity: ObjectIdentity) {
    const resolved = await authorizedObjectDefinition(ctx, identity);
    const { definition, name, revision, extensionRevision, references } = resolved;
    const [object] = await readableTargets(ctx, [
      { ...describe(definition, name, extensionRevision, references), revision },
    ]);
    return {
      object: object!,
      extensionSchema: "extensionSchema" in resolved ? resolved.extensionSchema : undefined,
      variantsConfigured: resolved.variantsConfigured,
    };
  }
  return {
    async discover(): Promise<ObjectDiscoveryPage> {
      const enabled = await authorizeObjectDefinitions(ctx);
      const builtins = await describeNative(
        ctx,
        nativeObjectDefinitions(ctx.scope.organizationId, enabled),
      );
      const visible = await readableTargets(ctx, builtins);
      return {
        builtins: visible,
      };
    },

    async get(identity: ObjectIdentity): Promise<DiscoveredObject> {
      return (await read(identity)).object;
    },

    async getWithVariantConfiguration(identity: ObjectIdentity) {
      const { object, variantsConfigured } = await read(identity);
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
