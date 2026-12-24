import { discussionTypes } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { requireOpenAccess } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { messageEntityReferences } from "../context/schema";
import { recordChangeHints } from "../realtime/routing";
import { workspaceTasks } from "../tasks/tasks.schema";
import { requireActiveChannel } from "./channel-record";
import { joinContainerAgents } from "./discussion-agents/discussion-agents";
import { messagingConversations } from "./schema";
import { and, eq, sql } from "drizzle-orm";

export async function hintDiscussionChange(
  ctx: RepositoryContext,
  conversation: {
    subjectEntityId: string | null;
    hasThreadDiscussions?: boolean;
    organizationId?: string;
  },
  message?: { id: string; threadId: string | null },
) {
  if (message && conversation.hasThreadDiscussions) {
    const organizationId = conversation.organizationId ?? ctx.scope.organizationId;
    const records = await ctx.db
      .select({
        entityId: entities.entityId,
        entityType: entities.entityType,
        accessEntityId: entities.accessEntityId,
      })
      .from(messageEntityReferences)
      .innerJoin(entities, eq(entities.entityId, messageEntityReferences.entityId))
      .where(
        and(
          eq(messageEntityReferences.organizationId, organizationId),
          eq(messageEntityReferences.messageId, message.threadId ?? message.id),
          eq(messageEntityReferences.purpose, "discussion"),
        ),
      );
    for (const record of records)
      for (const hint of recordChangeHints(organizationId, record, ["discussion", "related"]))
        ctx.effects.hint(hint);
  }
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
  const access = await ctx.requireAccess(conversation.subjectEntityId, "comment");
  requireOpenAccess(access);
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
    const access = await ctx.requireAccess(subjectEntityId, "view", { type: discussionTypes });
    const { entity } = access;
    const existing = await discussionOf(ctx, subjectEntityId);
    if (existing) return existing;
    const tasks = workspaceTasks(ctx.scope.organizationId);
    const [task] = await ctx.db
      .select({ fixed: tasks.sourceThreadDiscussion })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.scope.organizationId),
          eq(tasks.entityId, subjectEntityId),
        ),
      );
    if (task?.fixed)
      throw new ValidationError(
        "This task uses its source channel thread. Open the task's main discussion instead of creating a separate conversation.",
      );
    requireOpenAccess(access);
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
