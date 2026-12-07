import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../../core/actors/external-assistants.schema";
import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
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
import { agentOwnerUserId } from "../../agent-owner";
import { requireDiscussionPost, hintDiscussionChange } from "../../discussions";
import { validateBody } from "../../policy";
import { messagingMessages } from "../../schema";
import { clearMessageMentions, releaseDeletedMessages } from "./message-release";
import { setMessageSettled } from "./message-settlement";
import { transferThreads } from "./thread-transfers";
import { and, eq, isNull } from "drizzle-orm";

const mentionedPeople = (body: string) =>
  messageReferences(body).flatMap((reference) =>
    reference.kind === "person" ? [reference.id] : [],
  );

/** Whether the person in scope owns the agent whose actor wrote a message. */
async function ownsAgentAuthor(
  tx: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authorActorEntityId: string,
) {
  const [owned] = await tx
    .select({ id: actors.entityId })
    .from(actors)
    .leftJoin(
      userAgents,
      and(
        eq(userAgents.id, actors.userAgentId),
        eq(userAgents.organizationId, scope.organizationId),
      ),
    )
    .leftJoin(
      externalAssistants,
      and(
        eq(externalAssistants.id, actors.externalAssistantId),
        eq(externalAssistants.organizationId, scope.organizationId),
      ),
    )
    .where(
      and(
        eq(actors.organizationId, scope.organizationId),
        eq(actors.entityId, authorActorEntityId),
        eq(actors.type, "agent"),
        eq(agentOwnerUserId(), scope.userId),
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
  actor: { entityId: string; type: "human" | "agent" },
  messageId: string,
  body?: string,
) {
  const { db: tx } = context;
  const { message, conversation } = await requireMessage(tx, scope, messageId);
  await requireDiscussionPost(context, conversation);
  if (message.deletedAt) throw new AccessDeniedError();
  // Only a person acts as an owner. An agent shares its owner's user but changes only its own.
  if (
    message.authorActorEntityId !== actor.entityId &&
    (actor.type !== "human" || !(await ownsAgentAuthor(tx, scope, message.authorActorEntityId)))
  )
    throw new AccessDeniedError();
  await requireMutableMeetingMessages(tx, [messageId]);
  const deleting = body === undefined;
  if (!deleting) {
    // Attachments decide only whether an empty body is allowed.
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
  if (deleting) {
    await releaseDeletedMessages(tx, messageIds);
  } else {
    const { work } = await applyMessageEffects(context, scope, updated, conversation, {
      delivery: false,
    });
    referenced.push(...work);
    // An edit alerts only the people it newly mentions. Its own event key keeps the alert
    // when they already have one for this message.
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
          conversationId: conversation.id,
          conversationOrganizationId: conversation.organizationId,
          eventKey: `${messageId}:mention`,
        },
      );
  }
  // A deleted root names its thread, whose replies it deleted too.
  context.effects.hint({
    audience: realtimeKeys.conversation(conversation.id),
    domain: "messaging",
    scope: "edits",
    messageId: updated.id,
    threadId: updated.threadId,
  });
  for (const hint of referenceChangeHints(conversation.organizationId, referenced))
    context.effects.hint(hint);
  await hintDiscussionChange(context, conversation);
  return updated;
}

export function messageMutationOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  async function mutate(messageId: string, body?: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return db.transaction(async (tx) => {
      const { actor, context } = await authenticate(tx);
      await mutateMessageAs(context, scope, actor, messageId, body);
      return { id: messageId };
    });
  }
  /** Any person who can post may settle or reopen a live root message. Agents use settle_thread. */
  async function setSettled(messageId: string, settled: boolean) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return db.transaction(async (tx) => {
      const { actor, context } = await authenticate(tx);
      await setMessageSettled(context, scope, actor, { messageId, settled, replies: "reject" });
      return { id: messageId, settled };
    });
  }
  /**
   * Any person who can post in both channels may move a top-level message and all its replies to
   * another channel. Agents use move_messages.
   */
  async function moveThread(messageId: string, conversationId: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return db.transaction(async (tx) => {
      const { context } = await authenticate(tx);
      return transferThreads(context, scope, { messageIds: [messageId], conversationId });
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
