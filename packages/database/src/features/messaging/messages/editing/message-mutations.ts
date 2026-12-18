import { realtimeKeys } from "@substrate/contracts/realtime";
import type { ActorType } from "@substrate/contracts/records";

import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { inTransaction, type DatabaseExecutor } from "../../../../core/executor";
import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../../core/session/messaging";
import { messageReferences } from "../../../../core/text/references";
import { AccessDeniedError } from "../../../../errors";
import { applyMessageEffects } from "../../../context/message-references/message-effects";
import { messageAttachmentMetadata } from "../../../files/metadata";
import { requireMutableMeetingMessages } from "../../../meetings/messages";
import { notify } from "../../../notifications/effects";
import { referenceChangeHints } from "../../../realtime/routing";
import { requireMessage } from "../../access";
import { requireDiscussionPost, hintDiscussionChange } from "../../discussions";
import { validateBody } from "../../policy";
import { messagingMessages } from "../../schema";
import { trackMessages } from "../analytics";
import { moveMessages } from "./message-moves";
import { clearMessageMentions, releaseDeletedMessages } from "./message-release";
import { setMessageSettled } from "./message-settlement";
import { and, eq, isNull } from "drizzle-orm";

const mentionedPeople = (body: string) =>
  messageReferences(body).flatMap((reference) =>
    reference.kind === "person" ? [reference.id] : [],
  );

/** Whether the person in scope owns the agent whose actor wrote a message. */
export async function ownsAgentAuthor(
  tx: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authorActorEntityId: string,
) {
  const [owned] = await tx
    .select({ id: userAgents.id })
    .from(actors)
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        eq(actors.organizationId, scope.organizationId),
        eq(actors.entityId, authorActorEntityId),
        eq(actors.type, "agent"),
        eq(userAgents.organizationId, scope.organizationId),
        eq(userAgents.userId, scope.userId),
      ),
    )
    .limit(1);
  return !!owned;
}

/**
 * Edits a message, or deletes it when body is undefined. Its author can, and so can the person
 * who owns the agent that wrote it, while they can post in the conversation. People call it
 * through the messaging service; agents edit their own replies with the edit_message tool.
 */
export async function mutateMessageAs(
  context: RepositoryContext,
  scope: Readonly<SessionIdentity>,
  actor: { entityId: string; type: ActorType },
  messageId: string,
  body?: string,
) {
  const { db: tx } = context;
  const { message, conversation } = await requireMessage(tx, scope, messageId);
  await requireDiscussionPost(context, conversation);
  if (message.deletedAt) throw new AccessDeniedError();
  if (
    message.authorActorEntityId !== actor.entityId &&
    (actor.type !== "human" || !(await ownsAgentAuthor(tx, scope, message.authorActorEntityId)))
  )
    throw new AccessDeniedError();
  await requireMutableMeetingMessages(tx, [messageId]);
  const deleting = body === undefined;
  if (!deleting) {
    validateBody(body, body.trim() ? 0 : (await messageAttachmentMetadata(tx, [messageId])).length);
    if (body === message.body) return message;
  }
  const [updated] = await tx
    .update(messagingMessages)
    .set(deleting ? { body: "", deletedAt: new Date() } : { body, editedAt: new Date() })
    .where(
      and(
        eq(messagingMessages.id, messageId),
        eq(messagingMessages.authorActorEntityId, message.authorActorEntityId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .returning();
  if (!updated) throw new AccessDeniedError();
  const changed = [updated];
  if (deleting && !message.threadId) {
    const replies = await tx
      .update(messagingMessages)
      .set({ body: "", deletedAt: updated.deletedAt })
      .where(
        and(
          eq(messagingMessages.conversationId, conversation.id),
          eq(messagingMessages.threadId, messageId),
          isNull(messagingMessages.deletedAt),
        ),
      )
      .returning();
    changed.push(...replies);
  }
  const messageIds = changed.map(({ id }) => id);
  const referenced = await clearMessageMentions(tx, messageIds);
  let referencedAgentIds: string[] = [];
  if (deleting) {
    await releaseDeletedMessages(tx, messageIds);
  } else {
    const effects = await applyMessageEffects(context, scope, updated, conversation, {
      delivery: false,
    });
    referenced.push(...effects.work);
    referencedAgentIds = effects.referencedAgentIds;
    const before = new Set(mentionedPeople(message.body));
    const added = mentionedPeople(updated.body).filter(
      (id) => !before.has(id) && id !== actor.entityId,
    );
    if (added.length)
      await notify(
        context,
        [{ kind: "mention", recipients: added.map((actorEntityId) => ({ actorEntityId })) }],
        {
          messageId,
          threadId: updated.threadId,
          conversationId: conversation.id,
          conversationOrganizationId: conversation.organizationId,
          eventKey: `${messageId}:mention`,
        },
      );
  }
  trackMessages(context, deleting ? "message_deleted" : "message_edited", changed, conversation, {
    referencedAgentIds,
  });
  context.effects.hint({
    audience: realtimeKeys.conversation(conversation.id),
    domain: "messaging",
    scope: "edits",
    messageId: updated.id,
    threadId: updated.threadId,
  });
  for (const hint of referenceChangeHints(conversation.organizationId, referenced))
    context.effects.hint(hint);
  await hintDiscussionChange(context, conversation, updated);
  return updated;
}

export function messageMutationOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  async function mutate(messageId: string, body?: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return inTransaction(db, async (tx) => {
      const { actor, context } = await authenticate(tx);
      await mutateMessageAs(context, scope, actor, messageId, body);
      return { id: messageId };
    });
  }
  /** Any person who can post may settle or reopen a live root message. Agents use settle_thread. */
  async function setSettled(messageId: string, settled: boolean) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return inTransaction(db, async (tx) => {
      const { actor, context } = await authenticate(tx);
      await setMessageSettled(context, scope, actor, { messageId, settled, replies: "reject" });
      return { id: messageId, settled };
    });
  }
  /**
   * People move a message and its replies inside the workspace. Agents use move_messages.
   */
  async function moveThread(messageId: string, conversationId: string, threadId?: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return inTransaction(db, async (tx) => {
      const { context } = await authenticate(tx);
      return moveMessages(context, scope, {
        messageIds: [messageId],
        conversationId,
        threadId,
        to: threadId ? "thread" : "top_level",
      });
    });
  }
  return {
    editMessage: (messageId: string, body: string) => mutate(messageId, body),
    deleteMessage: (messageId: string) => mutate(messageId),
    settleMessage: (messageId: string) => setSettled(messageId, true),
    reopenMessage: (messageId: string) => setSettled(messageId, false),
    moveThread,
  };
}
