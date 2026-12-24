import type { DiscussionTarget } from "@substrate/contracts/context/input";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../errors";
import { messageEntityReferences } from "../context/schema";
import type { ReadMessage } from "../context/source";
import { workspaceTasks } from "../tasks/tasks.schema";
import { requireMessage, visibleConversationIds } from "./access";
import { requireActiveChannel } from "./channel-record";
import { messagingMessages } from "./schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/**
 * Undefined means a normal record discussion. A missing or hidden fixed thread remains bound,
 * with no IDs exposed and no fallback conversation.
 */
export async function sourceThreadDiscussion(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  entityId: string,
): Promise<DiscussionTarget | undefined> {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const [task] = await ctx.db
    .select({ fixed: tasks.sourceThreadDiscussion })
    .from(tasks)
    .where(and(eq(tasks.organizationId, ctx.scope.organizationId), eq(tasks.entityId, entityId)));
  if (!task?.fixed) return undefined;
  const [root] = await ctx.db
    .select({
      conversationId: messagingMessages.conversationId,
      threadId: messagingMessages.id,
    })
    .from(messageEntityReferences)
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(
      and(
        eq(messageEntityReferences.organizationId, ctx.scope.organizationId),
        eq(messageEntityReferences.entityId, entityId),
        eq(messageEntityReferences.purpose, "discussion"),
        isNull(messagingMessages.deletedAt),
        isNull(messagingMessages.threadId),
        inArray(messagingMessages.conversationId, visibleConversationIds(ctx.db, identity)),
      ),
    );
  return {
    kind: "thread",
    conversationId: root?.conversationId ?? null,
    threadId: root?.threadId ?? null,
    unavailable: !root,
  };
}

/** Only task creation workflows call this, in the task's creation transaction. */
export async function bindSourceThread(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  taskId: string,
  sourceMessageId: string,
  /** Already authorized for this reader in the current creation transaction. */
  readSource?: ReadMessage,
) {
  const { message, conversation } =
    readSource ?? (await requireMessage(ctx.db, identity, sourceMessageId));
  if (message.id !== sourceMessageId) throw new AccessDeniedError();
  if (conversation.organizationId !== ctx.scope.organizationId) throw new AccessDeniedError();
  if (conversation.kind !== "channel")
    throw new ValidationError(
      "useSourceThreadAsDiscussion needs a channel message, not a private chat or record discussion.",
    );
  if (message.deletedAt) throw new AccessDeniedError();
  await requireActiveChannel(ctx.db, conversation);
  const rootId = message.threadId ?? message.id;
  const { message: root } =
    rootId === message.id ? { message } : await requireMessage(ctx.db, identity, rootId);
  if (root.deletedAt || root.threadId || root.conversationId !== conversation.id)
    throw new ValidationError(
      "The source thread is no longer available. Choose a live channel message.",
    );
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const [changed] = await ctx.db
    .update(tasks)
    .set({ sourceThreadDiscussion: true })
    .where(
      and(
        eq(tasks.organizationId, ctx.scope.organizationId),
        eq(tasks.entityId, taskId),
        eq(tasks.sourceThreadDiscussion, false),
      ),
    )
    .returning({ id: tasks.entityId });
  if (!changed) throw new ValidationError("The task's discussion is already fixed.");
  await ctx.db.insert(messageEntityReferences).values({
    organizationId: ctx.scope.organizationId,
    conversationId: conversation.id,
    messageId: rootId,
    entityId: taskId,
    entityType: "task",
    purpose: "discussion",
    createdByActorEntityId: ctx.scope.actorEntityId,
  });
}
