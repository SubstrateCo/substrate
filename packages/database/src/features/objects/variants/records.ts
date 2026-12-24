import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import type { RowValues } from "@substrate/contracts/objects/fields";
import type {
  VariantMetadata,
  VariantSelection,
  VariantWrite,
} from "@substrate/contracts/objects/variants";
import { recordHint } from "@substrate/contracts/realtime";

import type { VariantChange } from "../../../core/objects/events";
import {
  extensionDefinition,
  extensionPatch,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";
import { availableStateIds, planVariant } from "../../../core/objects/variants/rules";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { claimExtensionSchema, loadExtensionSchemas } from "../extensions/catalog";
import { storedExtensionReferences, prepareReferenceWrite } from "../extensions/references";
import { editableRelation, referencePatch } from "../extensions/relation-fields";
import { scopedExtensionSchema } from "../extensions/scope";
import {
  requireExtensionSource,
  saveExtensionValues,
  storedExtensionValues,
} from "../extensions/values";
import { loadActiveVariantCatalog, readVariantCatalog, type VariantScope } from "./catalog";
import { objectVariantCatalogs, objectVariantRecords } from "./schema";
import { and, eq, sql } from "drizzle-orm";

/** Only name an endpoint to its own readers. The write already checked both sets of targets. */
export function hintExtensionChanges(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  source: Awaited<ReturnType<typeof requireExtensionSource>>,
  before: RowValues,
  after: RowValues,
  changedFields: string[],
) {
  const org = ctx.scope.organizationId;
  const { entityId } = source;
  ctx.effects.hint(recordHint(org, source, ["detail"]));
  const changed = new Set(changedFields);
  const hinted = new Set([entityId]);
  for (const { definition } of schema.fields) {
    if (!changed.has(definition.id)) continue;
    const field = editableRelation(definition);
    if (!field) continue;
    ctx.effects.hint(recordHint(org, { entityId, entityType: schema.objectKey }, ["related"]));
    if (field.type !== "record") continue;
    for (const ids of [before[field.id], after[field.id]]) {
      if (!Array.isArray(ids)) continue;
      for (const id of ids) {
        if (hinted.has(id)) continue;
        hinted.add(id);
        ctx.effects.hint(
          recordHint(org, { entityId: id, entityType: field.targetObjectKey }, ["related"]),
        );
      }
    }
  }
}

export interface PreparedVariant {
  category?: string;
  defaults: Record<string, string | number | boolean>;
  change?: VariantChange;
  selectionChange?: VariantChange;
  save(): Promise<void>;
}

const catalogScope = (ctx: RepositoryContext, scope: VariantScope) =>
  and(
    eq(objectVariantCatalogs.organizationId, ctx.scope.organizationId),
    eq(objectVariantCatalogs.objectKey, scope.objectKey),
    eq(objectVariantCatalogs.scopeId, scope.scopeId),
  );

const recordScope = (ctx: RepositoryContext, scope: VariantScope, entityId: string) =>
  and(
    eq(objectVariantRecords.organizationId, ctx.scope.organizationId),
    eq(objectVariantRecords.objectKey, scope.objectKey),
    eq(objectVariantRecords.entityId, entityId),
  );

async function readSelection(ctx: RepositoryContext, scope: VariantScope, entityId: string) {
  const [row] = await ctx.db
    .select()
    .from(objectVariantRecords)
    .where(recordScope(ctx, scope, entityId));
  if (!row) return undefined;
  if (row.scopeId !== scope.scopeId)
    throw new ConflictError("The variant belongs to a different scope.");
  const selection: VariantSelection = {
    variantId: row.variantId,
    stateId: row.stateId ?? undefined,
    revision: row.revision,
    version: row.version,
  };
  return selection;
}

/**
 * Trusted domain composition. The caller authorizes the scope and record and owns the
 * transaction. Save only after inserting the native record, before committing that transaction.
 */
export async function prepareVariant(
  ctx: RepositoryContext,
  input: {
    scope: VariantScope;
    entityId: string;
    creating: boolean;
    write?: VariantWrite;
    // eslint-disable-next-line deslop/no-unsafe-dictionary-type -- Table and extension codecs own the heterogeneous final values.
    values?: Record<string, unknown>;
    changedFieldIds?: readonly string[];
    extensions?: ScalarExtensionWrite;
    nativeSelection?: VariantSelection;
    category?: string;
    allowUnrestrictedInitialState?: boolean;
  },
): Promise<PreparedVariant | undefined> {
  const { scope, entityId } = input;
  const configured = await loadActiveVariantCatalog(ctx, scope);
  if (!configured && input.write) throw new ValidationError("This scope has no variant catalog.");
  if (!configured && !input.extensions) return undefined;

  const storedSelection = configured ? await readSelection(ctx, scope, entityId) : undefined;
  const native = input.nativeSelection;
  const current =
    storedSelection ??
    (configured?.catalog.variants.some((variant) => variant.id === native?.variantId)
      ? { ...native!, revision: configured.revision }
      : undefined);
  let write = input.write;
  if (configured && input.category !== undefined && !write) {
    const variantId =
      current?.variantId ?? (input.creating ? configured.catalog.defaultVariantId : undefined);
    const variant = configured.catalog.variants.find((item) => item.id === variantId);
    const lifecycle = configured.catalog.lifecycles.find(
      (item) => item.id === variant?.lifecycleId,
    );
    if (lifecycle) {
      let available = availableStateIds(configured.catalog, current);
      if (input.creating)
        available =
          lifecycle.transitions === undefined && input.allowUnrestrictedInitialState
            ? lifecycle.states.filter((state) => !state.retired).map((state) => state.id)
            : [lifecycle.initialStateId];
      const candidates = lifecycle.states.filter(
        (state) => state.category === input.category && available.includes(state.id),
      );
      if (candidates.length !== 1)
        throw new ValidationError("Select a unique permitted variant state for this task status.");
      write = {
        expectedRevision: configured.revision,
        expectedVersion: current?.version ?? 0,
        stateId: candidates[0]!.id,
      };
    }
  }
  // Native variants bind extension fields. Load their final values without reauthorizing
  // a record that may not have been inserted yet.
  // A supplied final snapshot is owned and guarded by its direct extension writer.
  // Do not load, claim, or persist that same extension state again.
  const key = input.values && !input.extensions ? undefined : scope.objectKey;
  const loadedSchema = key ? (await loadExtensionSchemas(ctx, [key])).get(key)! : undefined;
  const schema = loadedSchema ? scopedExtensionSchema(loadedSchema, scope.scopeId) : undefined;
  const stored =
    schema && !input.creating ? await storedExtensionValues(ctx, schema, entityId) : undefined;
  const applicableIds = new Set(schema?.fields.map(({ definition }) => definition.id));
  const before: RowValues = Object.fromEntries(
    Object.entries(stored?.values ?? {}).filter(([id]) => applicableIds.has(id)),
  );
  if (schema && !input.creating)
    Object.assign(before, await storedExtensionReferences(ctx, schema, entityId));
  const extensionWrite = input.extensions;
  let references: RowValues | undefined;
  if (extensionWrite) {
    if (!Number.isSafeInteger(extensionWrite.expectedVersion) || extensionWrite.expectedVersion < 0)
      throw new ValidationError("Invalid extension record revision.");
    if (
      schema!.revision !== extensionWrite.expectedSchemaVersion ||
      schema!.revision === 0 ||
      (stored?.version ?? 0) !== extensionWrite.expectedVersion
    )
      throw new ConflictError("The extension schema or values changed. Read the metadata again.");
    references = referencePatch(schema!, extensionWrite, true);
  }
  const definition = schema ? extensionDefinition(ctx.scope.organizationId, schema) : undefined;
  const supplied: { values: RowValues; changedFields: string[] } =
    definition && extensionWrite
      ? extensionPatch(definition, before, extensionWrite.set ?? {}, extensionWrite.clear ?? [])
      : { values: before, changedFields: [] };
  const planned = configured
    ? planVariant({
        ...configured,
        current,
        write,
        values: input.values ?? supplied.values,
        changedFieldIds: [...(input.changedFieldIds ?? []), ...supplied.changedFields],
        creating: input.creating,
        allowUnrestrictedInitialState: input.allowUnrestrictedInitialState,
      })
    : { defaults: {}, selection: undefined, category: undefined };
  const final = definition
    ? extensionPatch(
        definition,
        before,
        { ...planned.defaults, ...extensionWrite?.set },
        extensionWrite?.clear ?? [],
      )
    : undefined;
  const extensionChanges = final?.changedFields.length
    ? {
        before: Object.fromEntries(final.changedFields.map((id) => [id, before[id] ?? null])),
        after: Object.fromEntries(final.changedFields.map((id) => [id, final.values[id] ?? null])),
      }
    : undefined;
  const after = planned.selection;
  const change: VariantChange | undefined =
    after &&
    (!current ||
      after.variantId !== current.variantId ||
      after.stateId !== current.stateId ||
      after.revision !== current.revision ||
      after.version !== current.version)
      ? { ...scope, revision: configured!.revision, before: current, after }
      : undefined;
  // The native event needs these same field facts for combined subscription conditions.
  // This remains private; only the extension activity stores the scalar audit patch.
  if (change && extensionChanges) change.patch = extensionChanges;
  const selectionChange =
    change ??
    (after
      ? {
          ...scope,
          revision: configured!.revision,
          before: current,
          after: { ...after, revision: configured!.revision },
        }
      : undefined);
  const links =
    schema && final
      ? await prepareReferenceWrite(
          ctx,
          schema,
          entityId,
          before,
          final.values,
          final.changedFields,
          references,
        )
      : undefined;
  let saved = false;
  return {
    category: planned.category,
    defaults: planned.defaults,
    change,
    selectionChange,
    async save() {
      if (saved) throw new ConflictError("This variant preparation has already been saved.");
      saved = true;
      if (schema?.revision) await claimExtensionSchema(ctx, schema, schema.revision);
      if (configured) {
        const [claimed] = await ctx.db
          .update(objectVariantCatalogs)
          .set({ writeRevision: sql`${objectVariantCatalogs.writeRevision} + 1` })
          .where(
            and(catalogScope(ctx, scope), eq(objectVariantCatalogs.revision, configured.revision)),
          )
          .returning({ revision: objectVariantCatalogs.revision });
        if (!claimed) throw new ConflictError("The variant catalog changed. Read it again.");
      }
      if (schema && (extensionWrite || extensionChanges || after))
        await requireExtensionSource(ctx, schema, entityId, scope.scopeId);
      if (after) {
        const values = {
          variantId: after.variantId,
          stateId: after.stateId ?? null,
          revision: after.revision,
          version: after.version,
        };
        const [written] = storedSelection
          ? await ctx.db
              .update(objectVariantRecords)
              .set(values)
              .where(
                and(
                  recordScope(ctx, scope, entityId),
                  eq(objectVariantRecords.scopeId, scope.scopeId),
                  eq(objectVariantRecords.version, storedSelection.version),
                  eq(objectVariantRecords.revision, storedSelection.revision),
                ),
              )
              .returning({ entityId: objectVariantRecords.entityId })
          : await ctx.db
              .insert(objectVariantRecords)
              .values({
                organizationId: ctx.scope.organizationId,
                ...scope,
                entityId,
                ...values,
              })
              .onConflictDoNothing()
              .returning({ entityId: objectVariantRecords.entityId });
        if (!written) throw new ConflictError("The variant selection changed. Read it again.");
      }
      // The schema writeRevision CAS already guards every extension snapshot, including
      // absence and no-ops. Only changed values need a row insert/update.
      if (!schema || !final) return;
      if (!extensionChanges) {
        await links?.recheck();
        return;
      }
      await saveExtensionValues(ctx, schema, entityId, stored, final.values, final.changedFields);
      await links?.save();
      await ctx.touch(entityId, []);
      const source = await requireExtensionSource(ctx, schema, entityId, scope.scopeId);
      await links?.recheck();
      hintExtensionChanges(ctx, schema, source, before, final.values, final.changedFields);
      await recordActivity(
        ctx,
        { entityId, action: "updated", changes: extensionChanges },
        { entityId, entityType: schema.objectKey, accessEntityId: scope.scopeId },
      );
    },
  };
}

export async function readVariantMetadata(
  ctx: RepositoryContext,
  scope: VariantScope,
  entityId?: string,
): Promise<VariantMetadata | undefined> {
  if (entityId) {
    const access = await ctx.requireAccess(entityId, "view", { type: scope.objectKey });
    if (scope.scopeId !== access.entity.accessEntityId) throw new AccessDeniedError();
  }
  const configured = entityId
    ? await loadActiveVariantCatalog(ctx, scope)
    : await readVariantCatalog(ctx, scope);
  if (!configured) return undefined;
  const selection = entityId ? await readSelection(ctx, scope, entityId) : undefined;
  return {
    ...configured,
    selection,
    availableStateIds: availableStateIds(configured.catalog, selection),
  };
}
