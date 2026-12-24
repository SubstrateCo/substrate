import { enabledApps } from "../../core/apps/access";
import type { ObjectDefinition, ObjectIdentity } from "../../core/objects";
import {
  extensionObjectKeys,
  mergeObjectExtensions,
} from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { loadExtensionSchemas } from "./extensions/catalog";
import { visibleLookupSchema } from "./extensions/lookup-definitions";
import { scopedExtensionSchema } from "./extensions/scope";
import { nativeObjectDefinition } from "./native";
import type { VariantScope } from "./variants/catalog";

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
    definitions.some((definition) => definition.identity.key === key),
  );
  const schemas = await loadExtensionSchemas(ctx, keys, variantScope);
  return Promise.all(
    definitions.map(async (native) => {
      const key = native.identity.key;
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

/** Server-only definition with trusted codecs and bindings; discovery separately redacts targets. */
export async function authorizedObjectDefinition(ctx: RepositoryContext, identity: ObjectIdentity) {
  const enabled = await authorizeObjectDefinitions(ctx);
  const native = nativeObjectDefinition(ctx.scope.organizationId, identity.key, enabled);
  if (!native) throw new AccessDeniedError();
  return { ...(await resolveNativeDefinitions(ctx, [native]))[0]!, references: undefined };
}
