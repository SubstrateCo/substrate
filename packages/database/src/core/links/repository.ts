import { recordHint } from "@substrate/contracts/realtime";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { requireUnarchived, requireUnarchivedId } from "../entities/archive";
import { pageSize, type EntityAccess, type RepositoryContext } from "../repository-context";
import { entityLinks } from "./schema";
import { and, asc, eq, or, sql, type SQLWrapper } from "drizzle-orm";

export function relatedPair(entityId: string, otherEntityId: string) {
  return entityId < otherEntityId
    ? { sourceEntityId: entityId, targetEntityId: otherEntityId }
    : { sourceEntityId: otherEntityId, targetEntityId: entityId };
}

export function relatedLink(entityId: string | SQLWrapper, otherEntityId: string | SQLWrapper) {
  return and(
    eq(entityLinks.relationType, "related_to"),
    or(
      and(eq(entityLinks.sourceEntityId, entityId), eq(entityLinks.targetEntityId, otherEntityId)),
      and(eq(entityLinks.targetEntityId, entityId), eq(entityLinks.sourceEntityId, otherEntityId)),
    ),
  );
}

/** The `created_from` link from a record to the record it was created from. */
export function createdFromLink(entityId: string | SQLWrapper, fromEntityId: string | SQLWrapper) {
  return and(
    eq(entityLinks.relationType, "created_from"),
    eq(entityLinks.sourceEntityId, entityId),
    eq(entityLinks.targetEntityId, fromEntityId),
  );
}

/**
 * Records that a workflow created `entityId` from `fromEntityId`, in the workflow's transaction.
 * The caller has checked edit access on the new record and view access on the other. Writing it
 * again changes nothing.
 */
export async function recordCreatedFrom(
  context: RepositoryContext,
  entityId: string,
  fromEntityId: string,
) {
  if (entityId === fromEntityId) throw new ValidationError("A record cannot come from itself.");
  await context.db
    .insert(entityLinks)
    .values({
      organizationId: context.scope.organizationId,
      sourceEntityId: entityId,
      targetEntityId: fromEntityId,
      relationType: "created_from",
      createdByActorEntityId: context.scope.actorEntityId,
    })
    .onConflictDoNothing();
  for (const { entity } of await context.requireAccessAll([entityId, fromEntityId], "view"))
    context.effects.hint(recordHint(context.scope.organizationId, entity, ["related"]));
}

type RelatedInput = { entityId: string; otherEntityId: string };

/** Edit access on the record being changed and view access on the other, in one read. */
async function linkEnds(ctx: RepositoryContext, input: RelatedInput) {
  const ends = await ctx.requireAccessAll([input.entityId, input.otherEntityId], "view");
  if (ends[0]!.level !== "edit" && ends[0]!.level !== "owner") throw new AccessDeniedError();
  for (const { entity } of ends) requireUnarchived(entity);
  const containers = new Set(
    ends.flatMap(({ entity }) =>
      entity.accessEntityId === entity.entityId ? [] : [entity.accessEntityId],
    ),
  );
  for (const containerId of containers) await requireUnarchivedId(ctx, containerId);
  return ends;
}

export function linkRepository(context: RepositoryContext) {
  const { scope, db } = context;
  return {
    async create(input: RelatedInput) {
      // The caller's transaction, when there is one, so the write needs no savepoint.
      return context.transaction(async (ctx) => {
        const ends = await linkEnds(ctx, input);
        if (input.entityId === input.otherEntityId)
          throw new ValidationError("Cannot link a record to itself.");
        // A duplicate inserts nothing instead of failing, which would end the caller's transaction.
        const [link] = await ctx.db
          .insert(entityLinks)
          .values({
            organizationId: scope.organizationId,
            ...relatedPair(input.entityId, input.otherEntityId),
            relationType: "related_to",
            createdByActorEntityId: scope.actorEntityId,
          })
          .onConflictDoNothing()
          .returning();
        if (!link) throw new ConflictError("These records are already linked.");
        for (const { entity } of ends)
          ctx.effects.hint(recordHint(scope.organizationId, entity, ["related"]));
        return link;
      });
    },

    async list(entityId: string, options: { limit?: number } = {}, checked?: EntityAccess) {
      if (checked?.entity.entityId !== entityId) await context.requireAccess(entityId, "view");
      return db
        .select()
        .from(entityLinks)
        .where(
          and(
            eq(entityLinks.organizationId, scope.organizationId),
            or(eq(entityLinks.sourceEntityId, entityId), eq(entityLinks.targetEntityId, entityId)),
            context.readable(
              sql`CASE WHEN ${entityLinks.sourceEntityId} = ${entityId}
                THEN ${entityLinks.targetEntityId} ELSE ${entityLinks.sourceEntityId} END`,
            ),
          ),
        )
        .orderBy(
          asc(entityLinks.sourceEntityId),
          asc(entityLinks.targetEntityId),
          asc(entityLinks.relationType),
        )
        .limit(pageSize(options.limit));
    },

    async remove(input: RelatedInput) {
      return context.transaction(async (ctx) => {
        const ends = await linkEnds(ctx, input);
        const pair = relatedPair(input.entityId, input.otherEntityId);
        const deleted = await ctx.db
          .delete(entityLinks)
          .where(
            and(
              eq(entityLinks.organizationId, scope.organizationId),
              eq(entityLinks.sourceEntityId, pair.sourceEntityId),
              eq(entityLinks.targetEntityId, pair.targetEntityId),
              eq(entityLinks.relationType, "related_to"),
            ),
          )
          .returning({ sourceEntityId: entityLinks.sourceEntityId });
        if (!deleted.length) return false;
        for (const { entity } of ends)
          ctx.effects.hint(recordHint(scope.organizationId, entity, ["related"]));
        return true;
      });
    },
  };
}
