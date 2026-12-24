import { interactionKinds } from "@substrate/contracts/context/interactions";

import { AccessDeniedError } from "../../../errors";
import { entities } from "../../entities/schema";
import { RepositoryContext, pageSize, type EntityAccess } from "../../repository-context";
import { deletableAuthors, requireInteraction } from "../access";
import { parseInput } from "../inputs";
import { workspaceContacts } from "../workspace";
import { interactionWorkspaceRepository } from "./interaction-workspace.repository";
import { interactionRecordProjection } from "./objects";
import { moveParticipants, participantIds } from "./participants";
import { interactionTitle } from "./title";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

const interactionChanges = z.object({
  summary: z.string().trim().min(1).max(10000).optional(),
  kind: z.enum(interactionKinds).optional(),
  occurredAt: z.date().optional(),
  endedAt: z.date().nullable().optional(),
});
const timelineCursor = z.object({ occurredAt: z.date(), entityId: z.uuid() });
type TimelineOptions = { limit?: number; before?: z.input<typeof timelineCursor> };
type CheckedInteraction = Awaited<ReturnType<typeof requireInteraction>>;

export function contactInteractionRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const { contactInteractions, interactionParticipants } = workspaceContacts(scope.organizationId);
  const target = (entityId: string) =>
    and(
      eq(contactInteractions.organizationId, scope.organizationId),
      eq(contactInteractions.entityId, entityId),
    );

  return {
    ...interactionWorkspaceRepository(context),
    async get(entityId: string) {
      return (await requireInteraction(context, entityId)).interaction;
    },
    /** The interactions a contact took part in, newest first. */
    async listForContact(
      contactEntityId: string,
      options: TimelineOptions = {},
      checked?: EntityAccess,
    ) {
      if (checked?.entity.entityId !== contactEntityId || checked.entity.entityType !== "contact")
        await context.requireAccess(contactEntityId, "view", { type: "contact" });
      const cursor = options.before ? parseInput(timelineCursor, options.before) : undefined;
      return db
        .select(interactionRecordProjection(scope.organizationId))
        .from(interactionParticipants)
        .innerJoin(
          contactInteractions,
          and(
            eq(contactInteractions.organizationId, interactionParticipants.organizationId),
            eq(contactInteractions.entityId, interactionParticipants.interactionEntityId),
          ),
        )
        .where(
          and(
            eq(interactionParticipants.organizationId, scope.organizationId),
            eq(interactionParticipants.contactEntityId, contactEntityId),
            context.readable(contactInteractions.entityId, "view", "contact_interaction"),
            cursor
              ? sql`(date_trunc('milliseconds', ${interactionParticipants.occurredAt}), ${interactionParticipants.interactionEntityId}) < (date_trunc('milliseconds', ${cursor.occurredAt.toISOString()}::timestamptz), ${cursor.entityId}::uuid)`
              : undefined,
          ),
        )
        .orderBy(
          sql`date_trunc('milliseconds', ${interactionParticipants.occurredAt}) DESC`,
          desc(interactionParticipants.interactionEntityId),
        )
        .limit(pageSize(options.limit));
    },
    /** Writes only the supplied fields. Callers check origin rules and the merged times. */
    async update(
      entityId: string,
      input: z.input<typeof interactionChanges>,
      checked?: CheckedInteraction,
    ) {
      const value = parseInput(interactionChanges, input);
      return context.transaction(async (ctx) => {
        if (checked?.interaction.entityId !== entityId) {
          const current = await requireInteraction(ctx, entityId);
          await ctx.claimRoot(current.access);
        }
        const [row] = await ctx.db
          .update(contactInteractions)
          .set(value)
          .where(
            and(
              target(entityId),
              sql`EXISTS (
            SELECT 1 FROM ${entities} e
            WHERE e.organization_id = ${scope.organizationId}
              AND e.entity_id = ${entityId} AND e.deleted_at IS NULL
          )`,
            ),
          )
          .returning();
        if (!row) throw new AccessDeniedError();
        if (value.occurredAt) await moveParticipants(ctx, entityId, value.occurredAt);
        await ctx.updateHeader(
          entityId,
          value.summary === undefined ? {} : { title: interactionTitle(value.summary) },
        );
        return row;
      });
    },
    /** Deletes an interaction its author's person wrote, or any one for an admin. */
    async softDelete(entityId: string) {
      return context.transaction(async (ctx) => {
        const { interaction: existing, access } = await requireInteraction(ctx, entityId);
        await ctx.claimRoot(access);
        const author = existing.createdByActorEntityId;
        if (!(await deletableAuthors(ctx, [author])).has(author)) throw new AccessDeniedError();
        const deleted = await ctx.db
          .update(entities)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              eq(entities.entityId, entityId),
              isNull(entities.deletedAt),
            ),
          )
          .returning({ entityId: entities.entityId });
        if (!deleted.length) throw new AccessDeniedError();
        return { ...existing, participants: await participantIds(ctx, entityId) };
      });
    },
  };
}
