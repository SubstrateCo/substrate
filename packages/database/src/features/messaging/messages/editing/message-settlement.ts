import { realtimeKeys } from "@substrate/contracts/realtime";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import { applicationEvents } from "../../../events";
import { membershipHints } from "../../../realtime/routing";
import { pendingThreadTasks } from "../../../tasks/discussion-completion";
import { requireMessage, claimConversationChange } from "../../access";
import { writeMembers } from "../../conversations/members";
import { requireDiscussionPost } from "../../discussions";
import { messagingMessages } from "../../schema";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

/**
 * Settles or reopens a thread for anyone who can post in its conversation. A settled root folds
 * in the timeline; replies keep it settled. Settling a settled root keeps its first settler.
 * `replies: "root"` settles the root of a reply's thread; `"reject"` refuses a reply.
 */
export async function setMessageSettled(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  actor: { entityId: string; type: ActorType },
  change: { messageId: string; settled: boolean; replies: "root" | "reject" },
) {
  const { db } = ctx;
  const { message, conversation } = await requireMessage(db, identity, change.messageId);
  await requireDiscussionPost(ctx, conversation);
  if (message.threadId && change.replies === "reject")
    throw new ValidationError("Only a root message can be settled.");
  const rootId = message.threadId ?? message.id;
  const [root] = message.threadId
    ? await db
        .select({ deletedAt: messagingMessages.deletedAt, settledAt: messagingMessages.settledAt })
        .from(messagingMessages)
        .where(eq(messagingMessages.id, rootId))
    : [message];
  if (!root) throw new AccessDeniedError();
  if (root.deletedAt)
    throw change.replies === "root"
      ? new ValidationError("This thread's root message was deleted, so it cannot be settled.")
      : new AccessDeniedError();
  const pending =
    change.settled && !root.settledAt && conversation.hasThreadDiscussions
      ? await pendingThreadTasks(ctx, rootId, conversation.organizationId)
      : [];
  if (pending.length) await claimConversationChange(db, conversation);
  const joined =
    (
      await writeMembers(
        db,
        conversation.id,
        [{ ...actor, organizationId: identity.organizationId }],
        actor.type === "agent" ? "author" : "join",
      )
    ).length > 0;
  const [updated] = await db
    .update(messagingMessages)
    .set(
      change.settled
        ? { settledAt: new Date(), settledByActorEntityId: actor.entityId }
        : { settledAt: null, settledByActorEntityId: null },
    )
    .where(
      and(
        eq(messagingMessages.id, rootId),
        isNull(messagingMessages.deletedAt),
        change.settled
          ? isNull(messagingMessages.settledAt)
          : isNotNull(messagingMessages.settledAt),
      ),
    )
    .returning({ id: messagingMessages.id });
  if (joined)
    for (const hint of membershipHints(conversation, {
      joined: [
        { entityId: actor.entityId, organizationId: identity.organizationId, type: actor.type },
      ],
    }))
      ctx.effects.hint(hint);
  if (updated)
    ctx.effects.hint({
      audience: realtimeKeys.conversation(conversation.id),
      domain: "messaging",
      scope: "settles",
      messageId: rootId,
      threadId: null,
    });
  if (updated)
    await applicationEvents.emit("thread.updated", {
      context: ctx,
      threadId: rootId,
      // The guarded update only succeeds when the stored state was the opposite.
      before: { settled: !change.settled },
      after: { settled: change.settled },
      changedFields: ["settled"],
      pending,
    });
  return { messageId: rootId, conversationId: conversation.id };
}
