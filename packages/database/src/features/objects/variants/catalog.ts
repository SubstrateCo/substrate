import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { variantCatalog, type VariantCatalog } from "@substrate/contracts/objects/variants";
import { variantObjectKeys, type VariantObjectKey } from "@substrate/contracts/records";
import { taskStatusValues } from "@substrate/contracts/tasks";

import { requireAppsEnabled } from "../../../core/apps/access";
import { requireOpenAccess } from "../../../core/entities/archive";
import { extensionDefinition } from "../../../core/objects/extensions/definition";
import { validateVariantCatalog } from "../../../core/objects/variants/rules";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { crmStages } from "../../crm/schema";
import { claimCrmPipeline } from "../../crm/settings/pipeline";
import { authorizedObjectDefinition } from "../definitions";
import { claimExtensionSchema, readExtensionSchema } from "../extensions/catalog";
import { objectVariantCatalogs } from "./schema";
import { and, eq, sql } from "drizzle-orm";

export type VariantScope = {
  objectKey: VariantObjectKey;
  scopeId: string;
};

export const dealVariantScope = {
  objectKey: "deal",
  scopeId: "00000000-0000-0000-0000-000000000000",
} as const satisfies VariantScope;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateScope(scope: VariantScope) {
  if (
    !variantObjectKeys.includes(scope.objectKey) ||
    !uuid.test(scope.scopeId) ||
    (scope.objectKey === "deal"
      ? scope.scopeId !== dealVariantScope.scopeId
      : scope.scopeId === dealVariantScope.scopeId)
  )
    throw new ValidationError("Invalid variant scope.");
}

const catalogWhere = (ctx: RepositoryContext, scope: VariantScope) =>
  and(
    eq(objectVariantCatalogs.organizationId, ctx.scope.organizationId),
    eq(objectVariantCatalogs.objectKey, scope.objectKey),
    eq(objectVariantCatalogs.scopeId, scope.scopeId),
  );

async function authorizeScope(ctx: RepositoryContext, scope: VariantScope, write = false) {
  validateScope(scope);
  const actor = await ctx.requireActiveActor();
  await requireAppsEnabled(ctx, requiredAppsForEntityType(scope.objectKey));
  if (write && actor.type !== "human") throw new AccessDeniedError();
  if (scope.objectKey === "deal") {
    if (write) await ctx.requireOrganizationAdmin({ human: true });
    return;
  }
  const access = await ctx.requireAccess(scope.scopeId, write ? "owner" : "view", {
    type: scope.objectKey === "task" ? "project" : "table",
  });
  if (write) {
    requireOpenAccess(access);
    await ctx.claimRoot(access);
  }
}

/** Server-only. A catalog is readable only through its authorized workspace or container. */
export async function readVariantCatalog(
  ctx: RepositoryContext,
  scope: VariantScope,
): Promise<{ catalog: VariantCatalog; revision: number } | undefined> {
  await authorizeScope(ctx, scope);
  const [stored] = await ctx.db
    .select({ catalog: objectVariantCatalogs.catalog, revision: objectVariantCatalogs.revision })
    .from(objectVariantCatalogs)
    .where(catalogWhere(ctx, scope));
  return stored;
}

function validateRefresh(before: VariantCatalog, after: VariantCatalog) {
  const scoped = new Set(
    before.variants.flatMap((variant) => variant.fields.map((field) => field.fieldId)),
  );
  if (after.variants.some((variant) => variant.fields.some((field) => !scoped.has(field.fieldId))))
    throw new ValidationError("Scoping additional shared fields requires an explicit migration.");
  for (const variant of before.variants) {
    const next = after.variants.find((candidate) => candidate.id === variant.id);
    if (!next) throw new ValidationError("Retire variants instead of removing them.");
    if (variant.retired && !next.retired)
      throw new ValidationError("A retired variant cannot be reactivated.");
    if (variant.lifecycleId !== next.lifecycleId)
      throw new ValidationError("An existing variant's lifecycle cannot change.");
    if (variant.fields.some((field) => !next.fields.some((item) => item.fieldId === field.fieldId)))
      throw new ValidationError("Removing existing variant fields is not supported.");
    if (
      next.fields.some(
        (field) =>
          !!field.required !==
          !!variant.fields.find((item) => item.fieldId === field.fieldId)?.required,
      )
    )
      throw new ValidationError("Changing existing variant requirements requires a migration.");
  }
  for (const lifecycle of before.lifecycles) {
    const next = after.lifecycles.find((candidate) => candidate.id === lifecycle.id);
    if (!next) throw new ValidationError("Removing existing lifecycles is not supported.");
    for (const state of lifecycle.states) {
      const proposed = next.states.find((candidate) => candidate.id === state.id);
      if (!proposed || proposed.category !== state.category)
        throw new ValidationError("Existing states and their category bindings must be preserved.");
      if (state.retired && !proposed.retired)
        throw new ValidationError("A retired state cannot be reactivated.");
      const required = new Set(state.requiredFieldIds ?? []);
      const proposedRequired = proposed.requiredFieldIds ?? [];
      if (
        required.size !== proposedRequired.length ||
        proposedRequired.some((id) => !required.has(id))
      )
        throw new ValidationError("Changing existing state requirements requires a migration.");
    }
  }
}

async function publicationDefinition(ctx: RepositoryContext, scope: VariantScope) {
  if (scope.objectKey === "table_row")
    return {
      definition: (await authorizedObjectDefinition(ctx, { kind: "table", tableId: scope.scopeId }))
        .definition,
      schema: undefined,
    };
  const schema = await readExtensionSchema(ctx, scope.objectKey);
  // Never merge native fields: lifecycle categories bind to native commands, not field writes.
  return { definition: extensionDefinition(ctx.scope.organizationId, schema), schema };
}

async function categories(ctx: RepositoryContext, scope: VariantScope, catalog: VariantCatalog) {
  if (scope.objectKey === "task") return taskStatusValues;
  if (scope.objectKey === "table_row") return ["open", "completed", "canceled"];
  if (!(await claimCrmPipeline(ctx))) throw new ConflictError("The pipeline changed. Try again.");
  const stages = await ctx.db
    .select({ id: crmStages.id, retired: crmStages.retired })
    .from(crmStages)
    .where(eq(crmStages.organizationId, ctx.scope.organizationId));
  // Historical mappings must survive a rename after the stage and state retire.
  const active = new Set(
    catalog.lifecycles.flatMap(({ states }) =>
      states.filter((state) => !state.retired).map((state) => state.category),
    ),
  );
  return stages.filter((stage) => !stage.retired || !active.has(stage.id)).map((stage) => stage.id);
}

/** Trusted server entry point. Publication never migrates or rewrites record values. */
export function publishVariantCatalog(
  ctx: RepositoryContext,
  scope: VariantScope,
  expectedRevision: number,
  catalog: VariantCatalog,
) {
  return ctx.transaction(async (tx) => {
    // Enforce the same write-context boundary as native commands before any raw catalog write.
    void tx.effects;
    await authorizeScope(tx, scope, true);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new ValidationError("Invalid catalog revision.");
    const parsed = variantCatalog.safeParse(catalog);
    if (!parsed.success) throw new ValidationError("Invalid variant catalog.");
    const [previous] = await tx.db
      .select()
      .from(objectVariantCatalogs)
      .where(catalogWhere(tx, scope));
    if ((previous?.revision ?? 0) !== expectedRevision)
      throw new ConflictError("The variant catalog changed. Reload it and try again.");
    const { definition, schema } = await publicationDefinition(tx, scope);
    validateVariantCatalog(parsed.data, definition, await categories(tx, scope, parsed.data));
    if (previous) validateRefresh(previous.catalog, parsed.data);
    // Match native and direct-extension writers: extension schema → variant catalog.
    if (schema && schema.revision > 0) await claimExtensionSchema(tx, schema, schema.revision);
    if (previous) {
      // Record writes claim writeRevision too. A racing write invalidates this publication.
      const [claimed] = await tx.db
        .update(objectVariantCatalogs)
        .set({
          catalog: parsed.data,
          revision: previous.revision + 1,
          writeRevision: sql`${objectVariantCatalogs.writeRevision} + 1`,
        })
        .where(
          and(
            catalogWhere(tx, scope),
            eq(objectVariantCatalogs.revision, previous.revision),
            eq(objectVariantCatalogs.writeRevision, previous.writeRevision),
          ),
        )
        .returning({ revision: objectVariantCatalogs.revision });
      if (!claimed) throw new ConflictError("The variant catalog changed. Try again.");
    } else {
      const [created] = await tx.db
        .insert(objectVariantCatalogs)
        .values({ organizationId: tx.scope.organizationId, ...scope, catalog: parsed.data })
        .onConflictDoNothing()
        .returning({ revision: objectVariantCatalogs.revision });
      if (!created) throw new ConflictError("The variant catalog changed. Try again.");
    }
    return { catalog: parsed.data, revision: expectedRevision + 1 };
  });
}
