import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { variantCatalog, type VariantCatalog } from "@substrate/contracts/objects/variants";
import { variantObjectKeys, type VariantObjectKey } from "@substrate/contracts/records";
import { taskStatusValues } from "@substrate/contracts/tasks";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { requireAppsEnabled } from "../../../core/apps/access";
import { requireOpenAccess } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import {
  extensionDefinition,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";
import { validateVariantCatalog } from "../../../core/objects/variants/rules";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { crmStages } from "../../crm/schema";
import { claimCrmPipeline } from "../../crm/settings/pipeline";
import { tasks } from "../../tasks/tasks.schema";
import { authorizedObjectDefinition } from "../definitions";
import { claimExtensionSchema, readExtensionSchema } from "../extensions/catalog";
import { objectVariantCatalogs, objectVariantRecords } from "./schema";
import { and, eq, isNull, notExists, sql } from "drizzle-orm";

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

export async function authorizeVariantScope(
  ctx: RepositoryContext,
  scope: VariantScope,
  write = false,
  agent = false,
  claim = true,
) {
  validateScope(scope);
  const actor = await ctx.requireActiveActor();
  await requireAppsEnabled(ctx, requiredAppsForEntityType(scope.objectKey));
  if (write && actor.type !== (agent ? "agent" : "human")) throw new AccessDeniedError();
  if (scope.objectKey === "deal") {
    if (write) await ctx.requireOrganizationAdmin({ human: !agent });
    return;
  }
  const access = await ctx.requireAccess(scope.scopeId, write ? "owner" : "view", {
    type: scope.objectKey === "task" ? "project" : "table",
  });
  if (write) {
    requireOpenAccess(access);
    if (claim) await ctx.claimRoot(access);
  }
}

/** Server-only. A catalog is readable only through its authorized workspace or container. */
export async function readVariantCatalog(
  ctx: RepositoryContext,
  scope: VariantScope,
): Promise<{ catalog: VariantCatalog; revision: number } | undefined> {
  await authorizeVariantScope(ctx, scope);
  const [stored] = await ctx.db
    .select({ catalog: objectVariantCatalogs.catalog, revision: objectVariantCatalogs.revision })
    .from(objectVariantCatalogs)
    .where(catalogWhere(ctx, scope));
  return stored;
}

function validateRefresh(
  before: VariantCatalog,
  after: VariantCatalog,
  additions: ReadonlySet<string> = new Set(),
  unassigned: ReadonlySet<string> = new Set(),
  preserveTransitions = true,
) {
  const scoped = new Set(
    before.variants.flatMap((variant) => variant.fields.map((field) => field.fieldId)),
  );
  if (
    after.variants.some((variant) =>
      variant.fields.some((field) => !scoped.has(field.fieldId) && !additions.has(field.fieldId)),
    )
  )
    throw new ValidationError("Scoping additional shared fields requires an explicit migration.");
  for (const variant of before.variants) {
    const next = after.variants.find((candidate) => candidate.id === variant.id);
    if (!next) throw new ValidationError("Retire variants instead of removing them.");
    if (variant.retired && !next.retired)
      throw new ValidationError("A retired variant cannot be reactivated.");
    if (variant.lifecycleId !== next.lifecycleId && !unassigned.has(variant.id))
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
      if (preserveTransitions && !state.terminal && proposed.terminal)
        throw new ValidationError("Making an existing state terminal requires a migration.");
      const required = new Set(state.requiredFieldIds ?? []);
      const proposedRequired = proposed.requiredFieldIds ?? [];
      if (
        required.size !== proposedRequired.length ||
        proposedRequired.some((id) => !required.has(id))
      )
        throw new ValidationError("Changing existing state requirements requires a migration.");
      if (!preserveTransitions) continue;
      for (const target of lifecycle.states) {
        const previousTransition = lifecycle.transitions?.find(
          (item) => item.from === state.id && item.to === target.id,
        );
        const nextTransition = next.transitions?.find(
          (item) => item.from === state.id && item.to === target.id,
        );
        const wasAllowed =
          !state.terminal &&
          (lifecycle.transitions === undefined || previousTransition !== undefined);
        if (!wasAllowed || state.id === target.id) continue;
        if (next.transitions !== undefined && !nextTransition)
          throw new ValidationError("Restricting existing transitions requires a migration.");
        const requiredBefore = new Set(previousTransition?.requiredFieldIds ?? []);
        const requiredAfter = nextTransition?.requiredFieldIds ?? [];
        if (
          requiredBefore.size !== requiredAfter.length ||
          requiredAfter.some((id) => !requiredBefore.has(id))
        )
          throw new ValidationError(
            "Changing existing transition requirements requires a migration.",
          );
      }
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
  return publishCatalog(ctx, scope, expectedRevision, catalog);
}

/** Internal writer. Agent configuration publication owns approval classification. */
export function publishAgentVariantCatalog(
  ctx: RepositoryContext,
  scope: VariantScope,
  expectedRevision: number,
  catalog: VariantCatalog,
) {
  return publishCatalog(ctx, scope, expectedRevision, catalog, false, true);
}

/** Project editor additions cannot reinterpret existing records or scope another owner's fields. */
export function publishProjectTaskVariantCatalog(
  ctx: RepositoryContext,
  projectEntityId: string,
  expectedRevision: number,
  catalog: VariantCatalog,
  agent = false,
) {
  return publishCatalog(
    ctx,
    { objectKey: "task", scopeId: projectEntityId },
    expectedRevision,
    catalog,
    true,
    agent,
  );
}

/** Read-only compatibility preflight; callers authorize the scope before loading its metadata. */
export async function validateVariantCatalogPublication(
  ctx: RepositoryContext,
  scope: VariantScope,
  expectedRevision: number,
  catalog: VariantCatalog,
  options: {
    projectEditor?: boolean;
    schema?: ExtensionSchema;
    preserveTransitions?: boolean;
  } = {},
) {
  const tx = ctx;
  const projectEditor = options.projectEditor ?? false;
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
  const { definition, schema } = options.schema
    ? {
        definition: extensionDefinition(ctx.scope.organizationId, options.schema),
        schema: options.schema,
      }
    : await publicationDefinition(tx, scope);
  validateVariantCatalog(parsed.data, definition, await categories(tx, scope, parsed.data));
  const standard =
    scope.objectKey === "task" ? standardTaskConfiguration(scope.scopeId).catalog : undefined;
  // Archived tasks also keep virtual memberships; only deleted tasks can be ignored.
  const [virtual] = standard
    ? await tx.db
        .select({ entityId: tasks.entityId })
        .from(tasks)
        .innerJoin(
          entities,
          and(
            eq(entities.organizationId, tasks.organizationId),
            eq(entities.entityId, tasks.entityId),
          ),
        )
        .where(
          and(
            eq(tasks.organizationId, tx.scope.organizationId),
            eq(tasks.projectEntityId, scope.scopeId),
            isNull(entities.deletedAt),
            notExists(
              tx.db
                .select({ entityId: objectVariantRecords.entityId })
                .from(objectVariantRecords)
                .where(
                  and(
                    eq(objectVariantRecords.organizationId, tasks.organizationId),
                    eq(objectVariantRecords.objectKey, "task"),
                    eq(objectVariantRecords.entityId, tasks.entityId),
                  ),
                ),
            ),
          ),
        )
        .limit(1)
    : [];
  const before = previous?.catalog ?? (projectEditor || virtual ? standard : undefined);
  if (before) {
    const additions = new Set<string>();
    const unassigned = new Set<string>();
    if (!previous && !projectEditor)
      for (const variant of parsed.data.variants)
        for (const field of variant.fields) additions.add(field.fieldId);
    if (projectEditor && schema) {
      for (const field of schema.fields)
        if (field.owner === `project-task:${scope.scopeId}`) additions.add(field.definition.id);
      const rebound = before.variants.filter(
        (variant) =>
          variant.lifecycleId !==
          parsed.data.variants.find((next) => next.id === variant.id)?.lifecycleId,
      );
      if (rebound.length) {
        const assigned = await tx.db
          .select({ variantId: objectVariantRecords.variantId })
          .from(objectVariantRecords)
          .where(
            and(
              eq(objectVariantRecords.organizationId, tx.scope.organizationId),
              eq(objectVariantRecords.objectKey, scope.objectKey),
              eq(objectVariantRecords.scopeId, scope.scopeId),
            ),
          )
          .groupBy(objectVariantRecords.variantId);
        const ids = new Set(assigned.map((row) => row.variantId));
        if (virtual && standard) ids.add(standard.defaultVariantId!);
        for (const variant of rebound) if (!ids.has(variant.id)) unassigned.add(variant.id);
      }
    }
    validateRefresh(before, parsed.data, additions, unassigned, options.preserveTransitions);
  }
  return { previous, schema, catalog: parsed.data };
}

function publishCatalog(
  ctx: RepositoryContext,
  scope: VariantScope,
  expectedRevision: number,
  catalog: VariantCatalog,
  projectEditor = false,
  agent = false,
) {
  return ctx.transaction(async (tx) => {
    // Enforce the same write-context boundary as native commands before any raw catalog write.
    void tx.effects;
    await authorizeVariantScope(tx, scope, true, agent);
    if (scope.objectKey === "deal" && !(await claimCrmPipeline(tx)))
      throw new ConflictError("The pipeline changed. Try again.");
    const {
      previous,
      schema,
      catalog: proposed,
    } = await validateVariantCatalogPublication(tx, scope, expectedRevision, catalog, {
      projectEditor,
      // Trusted human catalog management retains its existing workflow controls.
      preserveTransitions: agent || projectEditor,
    });
    // Match native and direct-extension writers: extension schema → variant catalog.
    if (schema && schema.revision > 0) await claimExtensionSchema(tx, schema, schema.revision);
    if (previous) {
      // Record writes claim writeRevision too. A racing write invalidates this publication.
      const [claimed] = await tx.db
        .update(objectVariantCatalogs)
        .set({
          catalog: proposed,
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
        .values({ organizationId: tx.scope.organizationId, ...scope, catalog: proposed })
        .onConflictDoNothing()
        .returning({ revision: objectVariantCatalogs.revision });
      if (!created) throw new ConflictError("The variant catalog changed. Try again.");
    }
    return { catalog: proposed, revision: expectedRevision + 1 };
  });
}
