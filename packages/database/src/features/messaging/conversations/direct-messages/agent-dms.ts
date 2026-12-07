import { actors } from "../../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { withRemovalHints } from "../../../realtime/routing";
import { messagingConversations, messagingParticipants } from "../../schema";
import { and, eq, inArray, type SQL } from "drizzle-orm";

async function deleteDirectMessagesWith(tx: DatabaseExecutor, userId: string, agent: SQL) {
  const conversations = await tx
    .select({
      id: messagingConversations.id,
      organizationId: messagingConversations.organizationId,
      private: messagingConversations.private,
    })
    .from(messagingConversations)
    .innerJoin(
      messagingParticipants,
      eq(messagingParticipants.conversationId, messagingConversations.id),
    )
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .where(
      and(
        eq(messagingConversations.kind, "agent_dm"),
        eq(messagingConversations.createdBy, userId),
        agent,
      ),
    );
  if (!conversations.length) return;
  await withRemovalHints(
    tx,
    conversations,
    () =>
      tx.delete(messagingConversations).where(
        inArray(
          messagingConversations.id,
          conversations.map(({ id }) => id),
        ),
      ),
    { deleted: true },
  );
}

export function deleteAgentDirectMessages(
  tx: DatabaseExecutor,
  userId: string,
  userAgentId: string,
) {
  return deleteDirectMessagesWith(tx, userId, eq(actors.userAgentId, userAgentId));
}

/** Deletes the owner's direct conversations with a removed external assistant. */
export function deleteExternalAssistantDirectMessages(
  tx: DatabaseExecutor,
  userId: string,
  externalAssistantId: string,
) {
  return deleteDirectMessagesWith(tx, userId, eq(actors.externalAssistantId, externalAssistantId));
}
