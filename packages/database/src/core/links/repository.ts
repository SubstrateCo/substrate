import { recordHint } from "@substrate/contracts/realtime";

import { ValidationError, mapPostgresError } from "../../errors";
import { RepositoryContext, pageSize, type EntityAccess } from "../repository-context";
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

export function linkRepository(context: RepositoryContext) {
  const { scope, db } = context;
  return {
    async create(input: RelatedInput) {
      return db.transaction(async (tx) => {
        const ctx = new RepositoryContext(tx, scope);
        const left = await ctx.requireAccess(input.entityId, "edit");
        const right = await ctx.requireAccess(input.otherEntityId, "view");
        if (input.entityId === input.otherEntityId)
          throw new ValidationError("Cannot link a record to itself.");
        const [link] = await tx
          .insert(entityLinks)
          .values({
            organizationId: scope.organizationId,
            ...relatedPair(input.entityId, input.otherEntityId),
            relationType: "related_to",
            createdByActorEntityId: scope.actorEntityId,
          })
          .returning()
          .catch((error: Error) =>
            mapPostgresError(error, {
              uniqueConstraint: { entity_links_pair_unique: "These records are already linked." },
            }),
          );
        for (const { entity } of [left, right])
          ctx.effects.hint(recordHint(scope.organizationId, entity, ["related"]));
        return link!;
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
      await db.transaction(async (tx) => {
        const ctx = new RepositoryContext(tx, scope);
        const left = await ctx.requireAccess(input.entityId, "edit");
        const right = await ctx.requireAccess(input.otherEntityId, "view");
        const pair = relatedPair(input.entityId, input.otherEntityId);
        await tx
          .delete(entityLinks)
          .where(
            and(
              eq(entityLinks.organizationId, scope.organizationId),
              eq(entityLinks.sourceEntityId, pair.sourceEntityId),
              eq(entityLinks.targetEntityId, pair.targetEntityId),
              eq(entityLinks.relationType, "related_to"),
            ),
          );
        for (const { entity } of [left, right])
          ctx.effects.hint(recordHint(scope.organizationId, entity, ["related"]));
      });
    },
  };
}
