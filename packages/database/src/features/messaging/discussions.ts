import { discussionTypes } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { requireOpenRecord } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { recordChangeHints } from "../realtime/routing";
import { requireActiveChannel } from "./channel-record";
import { joinContainerAgents } from "./discussion-agents/discussion-agents";
import { messagingConversations } from "./schema";
import { and, eq, sql } from "drizzle-orm";

export async function hintDiscussionChange(
  ctx: RepositoryContext,
  conversation: { subjectEntityId: string | null },
) {
  if (!conversation.subjectEntityId) return;
  const { entity } = await ctx.requireAccess(conversation.subjectEntityId, "view");
  for (const hint of recordChangeHints(ctx.scope.organizationId, entity, ["discussion", "related"]))
    ctx.effects.hint(hint);
}

/**
 * Posting, editing and reacting in a record's discussion need comment access on the record and
 * an open record. Other conversations need nothing more than their membership rules.
 */
export async function requireDiscussionPost(
  ctx: RepositoryContext,
  conversation: {
    subjectEntityId: string | null;
    channelEntityId?: string | null;
    archivedAt?: Date | null;
  },
  allowArchivedChannel = false,
) {
  if (conversation.channelEntityId && !allowArchivedChannel)
    await requireActiveChannel(ctx.db, {
      channelEntityId: conversation.channelEntityId,
      archivedAt: conversation.archivedAt,
    });
  if (!conversation.subjectEntityId) return;
  await ctx.requireAccess(conversation.subjectEntityId, "comment");
  await requireOpenRecord(ctx, conversation.subjectEntityId);
}

/** Reads the subject's discussion ID, if it has one. The caller authorizes. */
export async function discussionOf(ctx: RepositoryContext, subjectEntityId: string) {
  const [existing] = await ctx.db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(
      and(
        eq(messagingConversations.organizationId, ctx.scope.organizationId),
        eq(messagingConversations.subjectEntityId, subjectEntityId),
      ),
    );
  return existing?.id ?? null;
}

/**
 * Returns the record's discussion, and opens it on first use. Readers of the record read the
 * discussion; opening it needs view access and an open record. Only types with `discuss` have one.
 */
export function ensureDiscussion(context: RepositoryContext, subjectEntityId: string) {
  return context.transaction(async (ctx) => {
    const { entity } = await ctx.requireAccess(subjectEntityId, "view", { type: discussionTypes });
    const existing = await discussionOf(ctx, subjectEntityId);
    if (existing) return existing;
    await requireOpenRecord(ctx, subjectEntityId);
    const [creator] = await ctx.db
      .select({ userId: sql<string>`coalesce(${actors.userId}, ${userAgents.userId})` })
      .from(actors)
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .where(eq(actors.entityId, ctx.scope.actorEntityId));
    if (!creator?.userId) throw new AccessDeniedError();
    const [created] = await ctx.db
      .insert(messagingConversations)
      .values({
        organizationId: ctx.scope.organizationId,
        subjectEntityId,
        kind: "discussion",
        private: true,
        createdBy: creator.userId,
      })
      .onConflictDoNothing({ target: messagingConversations.subjectEntityId })
      .returning();
    if (created) {
      await joinContainerAgents(ctx, created.id, entity);
      for (const hint of recordChangeHints(ctx.scope.organizationId, entity, ["discussion"]))
        ctx.effects.hint(hint);
      return created.id;
    }
    const concurrent = await discussionOf(ctx, subjectEntityId);
    if (!concurrent) throw new AccessDeniedError();
    return concurrent;
  });
}
