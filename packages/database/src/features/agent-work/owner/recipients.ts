import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../core/actors/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { liveAgentMember, requireMessage, requireThreadRoot } from "../../messaging/access";
import { messagingMessages, messagingParticipants } from "../../messaging/schema";
import { admit } from "../admission/admission";
import { bareAgentMention } from "../admission/messages/focus";
import { admitConversationMessages } from "../admission/messages/router";
import { runWorkflow } from "../workflow";
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";

/** A stale desktop must not deliver a prompt the conversation no longer shows. */
export function currentRecipientPrompt() {
  return and(
    eq(messagingMessages.needsMention, true),
    isNull(messagingMessages.editedAt),
    isNull(messagingMessages.deletedAt),
    sql`not exists (select 1 from ${messagingMessages} newer
      where newer.thread_id=coalesce(${messagingMessages.threadId},${messagingMessages.id})
        and newer.author_actor_entity_id=${messagingMessages.authorActorEntityId}
        and (newer.body ~ ${bareAgentMention}
          or (newer.reply_to_message_id is not null and newer.body=${messagingMessages.body}))
        and newer.deleted_at is null and (newer.created_at,newer.id)>(${messagingMessages.createdAt},${messagingMessages.id}))`,
  );
}

/** Claim the author's prompt once, in the same transaction as every delivery. */
export async function clarifyRecipients(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  messageId: string,
  actorIds: string[],
) {
  if (identity.actorEntityId) throw new AccessDeniedError();
  const { conversation, message } = await requireMessage(db, identity, messageId);
  if (conversation.archivedAt || !["channel", "group"].includes(conversation.kind))
    throw new AccessDeniedError();
  if (message.threadId) await requireThreadRoot(db, conversation.id, message.threadId);
  const [claimed] = await db
    .update(messagingMessages)
    .set({ needsMention: false })
    .where(
      and(
        eq(messagingMessages.id, messageId),
        eq(messagingMessages.authorOrganizationId, identity.organizationId),
        currentRecipientPrompt(),
        exists(
          db
            .select({ id: actors.entityId })
            .from(actors)
            .where(
              and(
                eq(actors.entityId, messagingMessages.authorActorEntityId),
                eq(actors.userId, identity.userId),
                eq(actors.type, "human"),
              ),
            ),
        ),
      ),
    )
    .returning({ id: messagingMessages.id });
  if (!claimed) throw new ConflictError("This message no longer needs a recipient.");
  const targets = actorIds.length
    ? await db
        .select({ actorId: actors.entityId })
        .from(messagingParticipants)
        .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
        .where(
          and(
            liveAgentMember(conversation.id),
            inArray(actors.entityId, actorIds),
            eq(actors.organizationId, identity.organizationId),
          ),
        )
    : [];
  if (targets.length !== actorIds.length) throw new AccessDeniedError();
  const effects = effectsFor(db);
  for (const { actorId } of targets) {
    const result = await admit(db, [
      {
        type: "message",
        conversationKind: conversation.kind,
        organizationId: identity.organizationId,
        author: { kind: "human", userId: identity.userId },
        message,
        implicitActorId: actorId,
      },
    ]);
    const hints = result.hints.length
      ? result.hints
      : await runWorkflow(
          admitConversationMessages(
            db,
            [message],
            { kind: "human", actorEntityId: message.authorActorEntityId },
            result.suppressFollows,
            { kind: "direct", actors: new Set([actorId]) },
          ),
        );
    if (!hints.length)
      throw new ConflictError("This agent cannot receive the request in this thread.");
    for (const hint of hints) effects.hint(hint);
  }
  effects.hint({
    domain: "agent-work",
    audience: realtimeKeys.user(identity.userId),
    workOrganizationId: identity.organizationId,
  });
}
