import type { HexColor } from "@substrate/contracts/colors";
import {
  labelChanges,
  labelDelta,
  newWorkspaceLabel,
  workspaceLabelIds,
  type WorkspaceLabel,
} from "@substrate/contracts/labels";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { archiveFilter, requireOpenAccess, setArchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { parseInput } from "../../core/validation";
import { AccessDeniedError, mapPostgresError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { entityLabels, labels } from "./schema";
import { and, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";
import type { z } from "zod";

// These projections are only used on records already scoped to the caller's workspace.
function activeAssignments(organizationId: string) {
  return sql`FROM ${entityLabels} AS assignment
    JOIN ${entities} AS label_header ON label_header.organization_id = assignment.organization_id
      AND label_header.entity_id = assignment.label_entity_id
    JOIN ${labels} AS label ON label.organization_id = assignment.organization_id
      AND label.entity_id = assignment.label_entity_id
    WHERE assignment.organization_id = ${organizationId}
      AND label_header.archived_at IS NULL AND label_header.deleted_at IS NULL`;
}

export function appliedLabels(organizationId: string, entityId: SQLWrapper) {
  return sql<WorkspaceLabel[]>`(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', label.entity_id, 'name', label_header.title, 'color', label.color
  ) ORDER BY lower(label_header.title), label.entity_id), '[]'::jsonb)
    ${activeAssignments(organizationId)} AND assignment.entity_id = ${entityId})`;
}

export function appliedLabelIds(organizationId: string, entityId: SQLWrapper) {
  return sql<string[]>`ARRAY(SELECT assignment.label_entity_id ${activeAssignments(organizationId)}
    AND assignment.entity_id = ${entityId} ORDER BY assignment.label_entity_id)`;
}

export function labeledEntities(organizationId: string, ids: string[]) {
  return sql`SELECT assignment.entity_id ${activeAssignments(organizationId)}
    AND ${inArray(sql`assignment.label_entity_id`, ids)}`;
}

async function activeIds(ctx: RepositoryContext, entityId: string) {
  const [row] = await ctx.db
    .select({
      ids: appliedLabelIds(ctx.scope.organizationId, sql`${entityId}::uuid`),
    })
    .from(entities)
    .where(
      and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, entityId)),
    );
  if (!row) throw new AccessDeniedError();
  return row.ids;
}

async function validateLabels(ctx: RepositoryContext, ids: string[]) {
  if (!ids.length) return;
  const rows = await ctx.db
    .select({ id: labels.entityId })
    .from(labels)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, labels.organizationId),
        eq(entities.entityId, labels.entityId),
      ),
    )
    .where(
      and(
        eq(labels.organizationId, ctx.scope.organizationId),
        inArray(labels.entityId, ids),
        isNull(entities.deletedAt),
        isNull(entities.archivedAt),
      ),
    );
  if (rows.length !== ids.length)
    throw new ValidationError(
      "Select active workspace labels. Refresh the label list and try again.",
    );
}

async function changeAssignments(
  ctx: RepositoryContext,
  entityId: string,
  add: string[],
  remove: string[],
) {
  const { organizationId } = ctx.scope;
  if (remove.length)
    await ctx.db
      .delete(entityLabels)
      .where(
        and(
          eq(entityLabels.organizationId, organizationId),
          eq(entityLabels.entityId, entityId),
          inArray(entityLabels.labelEntityId, remove),
        ),
      );
  if (add.length)
    await ctx.db
      .insert(entityLabels)
      .values(add.map((labelEntityId) => ({ organizationId, entityId, labelEntityId })));
}

/** The native task and file writers own authorization, activity and the transaction. */
export async function replaceLabels(ctx: RepositoryContext, entityId: string, ids: string[]) {
  const next = parseInput(workspaceLabelIds, ids);
  await validateLabels(ctx, next);
  const current = await activeIds(ctx, entityId);
  await changeAssignments(
    ctx,
    entityId,
    next.filter((id) => !current.includes(id)),
    current.filter((id) => !next.includes(id)),
  );
}

const selection = {
  id: labels.entityId,
  name: entities.title,
  color: labels.color,
  archived: sql<boolean>`${entities.archivedAt} IS NOT NULL`,
};

function catalog(
  ctx: RepositoryContext,
  filters: { id?: string; query?: string; archived?: RecordArchiveState } = {},
) {
  return ctx.db
    .select(selection)
    .from(labels)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, labels.organizationId),
        eq(entities.entityId, labels.entityId),
      ),
    )
    .where(
      and(
        eq(labels.organizationId, ctx.scope.organizationId),
        isNull(entities.deletedAt),
        filters.id ? eq(labels.entityId, filters.id) : undefined,
        filters.query
          ? sql`strpos(lower(${entities.title}), lower(${filters.query})) > 0`
          : undefined,
        archiveFilter(entities, filters.archived ?? "all"),
      ),
    )
    .orderBy(sql`lower(${entities.title})`, labels.entityId);
}

function hintCatalog(ctx: RepositoryContext) {
  ctx.effects.hint({
    audience: realtimeKeys.organization(ctx.scope.organizationId),
    domain: "organization",
    scope: "labels",
  });
}

function catalogError(error: Error): never {
  return mapPostgresError(error, {
    unique: "A label with this name already exists. Check archived labels too.",
  });
}

export function labelRepository(context: RepositoryContext) {
  return {
    async list(page?: {
      query?: string;
      archived: RecordArchiveState;
      offset: number;
      take: number;
    }) {
      await context.requireActiveActor();
      const rows = catalog(context, page);
      return page ? rows.limit(page.take).offset(page.offset) : rows;
    },
    create(input: { name: string; color?: HexColor }) {
      return context
        .transaction(async (ctx) => {
          const { name, color } = parseInput(newWorkspaceLabel, {
            name: input.name,
            color: input.color ?? "#6366f1",
          });
          const entity = await ctx.createEntity("label", { title: name });
          await ctx.db
            .insert(labels)
            .values({ organizationId: ctx.scope.organizationId, entityId: entity.entityId, color });
          await recordActivity(ctx, { entityId: entity.entityId, action: "created" }, entity);
          hintCatalog(ctx);
          return { id: entity.entityId, name, color, archived: false };
        })
        .catch(catalogError);
    },
    update(id: string, input: z.input<typeof labelChanges>) {
      return context
        .transaction(async (ctx) => {
          const patch = parseInput(labelChanges, input);
          const access = await ctx.requireStructuralAccess(id, "edit", { type: "label" });
          const [before] = await catalog(ctx, { id });
          if (!before) throw new AccessDeniedError();
          if (patch.name !== undefined || patch.color !== undefined) requireOpenAccess(access);
          const name = patch.name ?? before.name;
          const color = patch.color ?? before.color;
          const archived = patch.archived ?? before.archived;
          if (name !== before.name || color !== before.color) {
            if (color !== before.color)
              await ctx.db
                .update(labels)
                .set({ color })
                .where(
                  and(eq(labels.organizationId, ctx.scope.organizationId), eq(labels.entityId, id)),
                );
            await ctx.updateHeader(id, { title: name });
            await recordActivity(ctx, { entityId: id, action: "updated" }, access);
            hintCatalog(ctx);
          }
          if (archived !== before.archived && (await setArchived(ctx, access, archived))) {
            await recordActivity(
              ctx,
              { entityId: id, action: archived ? "archived" : "restored" },
              access,
            );
            hintCatalog(ctx);
          }
          return { id, name, color, archived };
        })
        .catch(catalogError);
    },
    delete(id: string) {
      return context.transaction(async (ctx) => {
        await ctx.requireOrganizationAdmin({ human: true });
        await ctx.requireStructuralAccess(id, "edit", { type: "label" });
        const { organizationId } = ctx.scope;
        await ctx.db
          .delete(entityLabels)
          .where(
            and(
              eq(entityLabels.organizationId, organizationId),
              eq(entityLabels.labelEntityId, id),
            ),
          );
        await ctx.db
          .update(entities)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(entities.organizationId, organizationId), eq(entities.entityId, id)));
        hintCatalog(ctx);
        return { id };
      });
    },
    assign(id: string, input: z.input<typeof labelDelta>) {
      return context.transaction(async (ctx) => {
        const { add = [], remove = [] } = parseInput(labelDelta, input);
        const access = await ctx.requireStructuralAccess(id, "edit", { type: ["task", "file"] });
        requireOpenAccess(access);
        await validateLabels(ctx, [...add, ...remove]);
        const current = await activeIds(ctx, id);
        const additions = add.filter((label) => !current.includes(label));
        const removals = remove.filter((label) => current.includes(label));
        if (!additions.length && !removals.length) return { id };
        if (current.length + additions.length - removals.length > 100)
          throw new ValidationError("Use at most 100 labels per record.");
        await changeAssignments(ctx, id, additions, removals);
        await ctx.touch(id);
        await recordActivity(ctx, { entityId: id, action: "labels_changed" }, access);
        return { id };
      });
    },
  };
}
