import { actors } from "../../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { withRemovalHints } from "../../../realtime/routing";
import { messagingConversations, messagingParticipants } from "../../schema";
import { and, eq, inArray } from "drizzle-orm";

export async function deleteAgentDirectMessages(
  tx: DatabaseExecutor,
  userId: string,
  userAgentId: string,
) {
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
        eq(actors.userAgentId, userAgentId),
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
