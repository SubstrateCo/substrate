import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { messageEntityReferences } from "../context/schema";
import { claimConversationChange, requireMessage } from "../messaging/access";
import { requireDiscussionPost } from "../messaging/discussions";
import { setMessageSettled } from "../messaging/messages/editing/message-settlement";
import { messagingMessages } from "../messaging/schema";
import { liveTask } from "./access";
import type { TaskRow } from "./record";
import { taskRepository } from "./repository";
import { workspaceTasks } from "./tasks.schema";
import { and, eq, isNull, ne, sql } from "drizzle-orm";

/** Only main-discussion bindings participate; ordinary source and context links do not. */
export function pendingThreadTasks(
  ctx: RepositoryContext,
  threadId: string,
  organizationId: string,
) {
  const tasks = workspaceTasks(organizationId);
  return ctx.db
    .select({ entityId: tasks.entityId })
    .from(messageEntityReferences)
    .innerJoin(
      tasks,
      and(
        eq(tasks.organizationId, messageEntityReferences.organizationId),
        eq(tasks.entityId, messageEntityReferences.entityId),
      ),
    )
    .where(
      and(
        eq(messageEntityReferences.organizationId, organizationId),
        eq(messageEntityReferences.messageId, threadId),
        eq(messageEntityReferences.purpose, "discussion"),
        eq(tasks.sourceThreadDiscussion, true),
        ne(tasks.status, "completed"),
        liveTask(tasks),
      ),
    )
    .orderBy(tasks.entityId);
}

/** Use the normal update path for permission, archive, activity and notification rules. */
export async function completeThreadTasks(ctx: RepositoryContext, pending: { entityId: string }[]) {
  for (const task of pending)
    await taskRepository(ctx).update(task.entityId, { status: "completed" });
}

/**
 * Claims the channel before writing the task. Concurrent completions of different tasks then
 * cannot both miss the other's completion; a stale claimant retries through the usual conflict.
 */
export async function prepareTaskThreadCompletion(
  ctx: RepositoryContext,
  task: TaskRow,
  status: TaskRow["status"] | undefined,
) {
  if (!task.sourceThreadDiscussion || status !== "completed" || task.status === status) return;
  const [root] = await ctx.db
    .select({
      id: messagingMessages.id,
      settledAt: messagingMessages.settledAt,
    })
    .from(messageEntityReferences)
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(
      and(
        eq(messageEntityReferences.organizationId, ctx.scope.organizationId),
        eq(messageEntityReferences.entityId, task.entityId),
        eq(messageEntityReferences.purpose, "discussion"),
        isNull(messagingMessages.deletedAt),
        isNull(messagingMessages.threadId),
      ),
    );
  // A removed source must not stop task work. An already settled thread needs no sync.
  if (!root || root.settledAt) return undefined;
  const [actor] = await ctx.db
    .select({
      entityId: actors.entityId,
      type: actors.type,
      userId: sql<string>`coalesce(${actors.userId}, ${userAgents.userId})`,
    })
    .from(actors)
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.entityId, ctx.scope.actorEntityId),
      ),
    );
  if (!actor?.userId) throw new AccessDeniedError();
  const identity: SessionIdentity = {
    organizationId: ctx.scope.organizationId,
    userId: actor.userId,
    actorEntityId: actor.type === "agent" ? actor.entityId : undefined,
  };
  const { conversation } = await requireMessage(ctx.db, identity, root.id);
  await requireDiscussionPost(ctx, conversation);
  await claimConversationChange(ctx.db, conversation);
  return { rootId: root.id, identity, actor };
}

export async function settleCompletedTaskThread(
  ctx: RepositoryContext,
  prepared: Awaited<ReturnType<typeof prepareTaskThreadCompletion>>,
) {
  if (
    !prepared ||
    (await pendingThreadTasks(ctx, prepared.rootId, ctx.scope.organizationId)).length
  )
    return;
  await setMessageSettled(ctx, prepared.identity, prepared.actor, {
    messageId: prepared.rootId,
    settled: true,
    replies: "reject",
  });
}
