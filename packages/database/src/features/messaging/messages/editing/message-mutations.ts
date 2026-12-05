import { realtimeKeys } from "@substrate/contracts/realtime";

import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import { applyMessageEffects } from "../../../context/message-references/message-effects";
import { messageAttachmentMetadata } from "../../../files/metadata";
import { requireMutableMeetingMessages } from "../../../meetings/messages";
import { messageChangeHints, referenceChangeHints } from "../../../realtime/routing";
import { loadConversation } from "../../access";
import { writeMembers } from "../../conversations/members";
import { requireDiscussionPost, hintDiscussionChange } from "../../discussions";
import { validateBody } from "../../policy";
import { messagingMessages } from "../../schema";
import { clearMessageMentions, releaseDeletedMessages } from "./message-release";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

export function messageMutationOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  async function mutate(messageId: string, body?: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return db.transaction(async (tx) => {
      const { actor, context } = await authenticate(tx);
      const [message] = await tx
        .select()
        .from(messagingMessages)
        .where(eq(messagingMessages.id, messageId));
      if (!message) throw new AccessDeniedError();
      const conversation = await loadConversation(tx, scope, message.conversationId);
      await requireDiscussionPost(context, conversation);
      if (message.authorActorEntityId !== actor.entityId || message.deletedAt)
        throw new AccessDeniedError();
      await requireMutableMeetingMessages(tx, [messageId]);
      const deleting = body === undefined;
      if (!deleting) {
        const attachments = await messageAttachmentMetadata(tx, [messageId]);
        validateBody(body, attachments.length);
        if (body === message.body) return { id: messageId };
      }
      const [updated] = await tx
        .update(messagingMessages)
        .set(deleting ? { body: "", deletedAt: new Date() } : { body, editedAt: new Date() })
        .where(
          and(
            eq(messagingMessages.id, messageId),
            eq(messagingMessages.authorActorEntityId, actor.entityId),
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
      }
      for (const changedMessage of changed)
        context.effects.hint({
          audience: realtimeKeys.conversation(conversation.id),
          domain: "messaging",
          messageId: changedMessage.id,
          threadId: changedMessage.threadId,
        });
      for (const hint of referenceChangeHints(conversation.organizationId, referenced))
        context.effects.hint(hint);
      await hintDiscussionChange(context, conversation);
      return { id: messageId };
    });
  }
  /** Any person who can post may settle or reopen a live root message. */
  async function setSettled(messageId: string, settled: boolean) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return db.transaction(async (tx) => {
      const { actor, context } = await authenticate(tx);
      const [message] = await tx
        .select({
          conversationId: messagingMessages.conversationId,
          threadId: messagingMessages.threadId,
          deletedAt: messagingMessages.deletedAt,
        })
        .from(messagingMessages)
        .where(eq(messagingMessages.id, messageId));
      if (!message) throw new AccessDeniedError();
      const conversation = await loadConversation(tx, scope, message.conversationId);
      await requireDiscussionPost(context, conversation);
      if (message.threadId) throw new ValidationError("Only a root message can be settled.");
      if (message.deletedAt) throw new AccessDeniedError();
      const joined =
        (
          await writeMembers(
            tx,
            conversation.id,
            [{ ...actor, organizationId: scope.organizationId }],
            "join",
          )
        ).length > 0;
      const [updated] = await tx
        .update(messagingMessages)
        .set(
          settled
            ? { settledAt: new Date(), settledByActorEntityId: actor.entityId }
            : { settledAt: null, settledByActorEntityId: null },
        )
        .where(
          and(
            eq(messagingMessages.id, messageId),
            isNull(messagingMessages.deletedAt),
            settled ? isNull(messagingMessages.settledAt) : isNotNull(messagingMessages.settledAt),
          ),
        )
        .returning({ id: messagingMessages.id });
      const change = {
        conversationId: conversation.id,
        organizationId: scope.organizationId,
        messageId,
        threadId: null,
      };
      if (joined)
        for (const hint of messageChangeHints(change, { joined })) context.effects.hint(hint);
      else if (updated)
        context.effects.hint({
          audience: realtimeKeys.conversation(conversation.id),
          domain: "messaging",
          messageId,
          threadId: null,
        });
      return { id: messageId, settled };
    });
  }
  return {
    editMessage: (messageId: string, body: string) => mutate(messageId, body),
    deleteMessage: (messageId: string) => mutate(messageId),
    settleMessage: (messageId: string) => setSettled(messageId, true),
    reopenMessage: (messageId: string) => setSettled(messageId, false),
  };
}
