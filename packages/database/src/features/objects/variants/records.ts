import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import type {
  VariantMetadata,
  VariantSelection,
  VariantWrite,
} from "@substrate/contracts/objects/variants";
import type { RowValues } from "@substrate/contracts/tables/input";

import type { VariantChange } from "../../../core/objects/events";
import { extensionDefinition, extensionPatch } from "../../../core/objects/extensions/definition";
import { objectExtensionValues } from "../../../core/objects/extensions/schema";
import { availableStateIds, planVariant } from "../../../core/objects/variants/rules";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { claimExtensionSchema, loadExtensionSchemas } from "../extensions/catalog";
import { storedExtensionReferences } from "../extensions/references";
import { scopedExtensionSchema } from "../extensions/scope";
import { dealVariantScope, readVariantCatalog, type VariantScope } from "./catalog";
import { objectVariantCatalogs, objectVariantRecords } from "./schema";
import { and, eq, sql } from "drizzle-orm";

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

async function loadCatalog(ctx: RepositoryContext, scope: VariantScope) {
  const [row] = await ctx.db
    .select({ catalog: objectVariantCatalogs.catalog, revision: objectVariantCatalogs.revision })
    .from(objectVariantCatalogs)
    .where(catalogScope(ctx, scope));
  return row;
}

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
  const configured = await loadCatalog(ctx, scope);
  if (!configured && input.write) throw new ValidationError("This scope has no variant catalog.");
  if (!configured && !input.extensions) return undefined;
  if (scope.objectKey === "table_row" && input.extensions)
    throw new ValidationError("Table rows use table values, not scalar extensions.");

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
  // A supplied final snapshot is owned and guarded by its writer (table or direct
  // extension patch). Do not load, claim, or persist that same extension state again.
  const key =
    scope.objectKey === "table_row" || (input.values && !input.extensions)
      ? undefined
      : scope.objectKey;
  const loadedSchema = key ? (await loadExtensionSchemas(ctx, [key])).get(key)! : undefined;
  const schema = loadedSchema
    ? scopedExtensionSchema(loadedSchema, scope.objectKey === "task" ? scope.scopeId : undefined)
    : undefined;
  const extensionWhere = key
    ? and(
        eq(objectExtensionValues.organizationId, ctx.scope.organizationId),
        eq(objectExtensionValues.objectKey, key),
        eq(objectExtensionValues.entityId, entityId),
      )
    : undefined;
  const [stored] = key
    ? await ctx.db.select().from(objectExtensionValues).where(extensionWhere)
    : [];
  const applicableIds = new Set(schema?.fields.map(({ definition }) => definition.id));
  const hiddenValues = Object.fromEntries(
    Object.entries(stored?.values ?? {}).filter(([id]) => !applicableIds.has(id)),
  );
  const before = Object.fromEntries(
    Object.entries(stored?.values ?? {}).filter(([id]) => applicableIds.has(id)),
  );
  const extensionWrite = input.extensions;
  if (extensionWrite) {
    if (!Number.isSafeInteger(extensionWrite.expectedVersion) || extensionWrite.expectedVersion < 0)
      throw new ValidationError("Invalid extension record revision.");
    if (
      schema!.revision !== extensionWrite.expectedSchemaVersion ||
      schema!.revision === 0 ||
      (stored?.version ?? 0) !== extensionWrite.expectedVersion
    )
      throw new ConflictError("The extension schema or values changed. Read the metadata again.");
    const scalarIds = new Set(
      schema!.fields
        .filter(({ definition }) => definition.type !== "record" && definition.type !== "actor")
        .map(({ definition }) => definition.id),
    );
    for (const id of [...Object.keys(extensionWrite.set ?? {}), ...(extensionWrite.clear ?? [])])
      if (!scalarIds.has(id))
        throw new ValidationError("Extensions accept only existing scalar field IDs.");
  }
  const definition = schema ? extensionDefinition(ctx.scope.organizationId, schema) : undefined;
  const supplied: { values: RowValues; changedFields: string[] } =
    definition && extensionWrite
      ? extensionPatch(definition, before, extensionWrite.set ?? {}, extensionWrite.clear ?? [])
      : { values: before, changedFields: [] };
  const referenceValues =
    configured && schema && schema.fields.some(({ definition }) => definition.type === "record")
      ? await storedExtensionReferences(ctx, schema, entityId)
      : {};
  const planned = configured
    ? planVariant({
        ...configured,
        current,
        write,
        values: input.values ?? { ...referenceValues, ...supplied.values },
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
      if (!key || !final || !extensionChanges) return;
      if (!stored) {
        const [inserted] = await ctx.db
          .insert(objectExtensionValues)
          .values({
            organizationId: ctx.scope.organizationId,
            objectKey: key,
            entityId,
            values: { ...hiddenValues, ...final.values },
            version: 1,
          })
          .onConflictDoNothing()
          .returning({ entityId: objectExtensionValues.entityId });
        if (!inserted) throw new ConflictError("The extension values changed. Read them again.");
      } else {
        const [updated] = await ctx.db
          .update(objectExtensionValues)
          .set({
            values: { ...hiddenValues, ...final.values },
            version: stored.version + 1,
          })
          .where(and(extensionWhere, eq(objectExtensionValues.version, stored.version)))
          .returning({ entityId: objectExtensionValues.entityId });
        if (!updated) throw new ConflictError("The extension values changed. Read them again.");
      }
      await ctx.touch(entityId);
      await recordActivity(
        ctx,
        { entityId, action: "updated", changes: extensionChanges },
        { entityId, entityType: key, accessEntityId: key === "deal" ? entityId : scope.scopeId },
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
    const expected =
      scope.objectKey === "deal" ? dealVariantScope.scopeId : access.entity.accessEntityId;
    if (scope.scopeId !== expected) throw new AccessDeniedError();
  }
  const configured = entityId
    ? await loadCatalog(ctx, scope)
    : await readVariantCatalog(ctx, scope);
  if (!configured) return undefined;
  const selection = entityId ? await readSelection(ctx, scope, entityId) : undefined;
  return {
    ...configured,
    selection,
    availableStateIds: availableStateIds(configured.catalog, selection),
  };
}
