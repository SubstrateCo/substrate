import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import { messageChangeHints } from "../../../realtime/routing";
import { requireMessage } from "../../access";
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
  actor: { entityId: string; type: "human" | "agent" },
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
        .select({ deletedAt: messagingMessages.deletedAt })
        .from(messagingMessages)
        .where(eq(messagingMessages.id, rootId))
    : [message];
  if (!root) throw new AccessDeniedError();
  if (root.deletedAt)
    throw change.replies === "root"
      ? new ValidationError("This thread's root message was deleted, so it cannot be settled.")
      : new AccessDeniedError();
  // An agent becomes an author, as when it replies; a person joins a public channel.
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
  const changed = {
    conversationId: conversation.id,
    organizationId: identity.organizationId,
    messageId: rootId,
    threadId: null,
  };
  if (joined) for (const hint of messageChangeHints(changed, { joined })) ctx.effects.hint(hint);
  else if (updated)
    ctx.effects.hint({
      audience: realtimeKeys.conversation(conversation.id),
      domain: "messaging",
      messageId: rootId,
      threadId: null,
    });
  return { messageId: rootId, conversationId: conversation.id };
}
