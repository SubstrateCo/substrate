import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messageReferences } from "../../../../core/text/references";
import { liveAgentMember, visibleConversations } from "../../../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../../messaging/schema";
import type { MessageTrigger } from "../admission";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

export async function threadAddress(db: DatabaseExecutor, trigger: MessageTrigger) {
  const { message, author, organizationId, conversationKind } = trigger;
  if (conversationKind !== "channel" && conversationKind !== "group") return;
  if (message.replyToMessageId) return;
  if (
    author.kind !== "human" ||
    !message.threadId ||
    messageReferences(message.body).some((ref) => ref.kind === "agent")
  )
    return;
  // Count all authors before eligibility checks. A departed participant must never
  // turn a shared conversation into a direct instruction to the last agent left.
  const authors = await db
    .selectDistinct({
      id: actors.entityId,
      userId: actors.userId,
      owner: userAgents.userId,
      organizationId: actors.organizationId,
    })
    .from(messagingMessages)
    .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        eq(messagingMessages.conversationId, message.conversationId),
        or(
          eq(messagingMessages.id, message.threadId),
          eq(messagingMessages.threadId, message.threadId),
        ),
      ),
    )
    .limit(10);
  if (
    authors.length < 2 ||
    authors.length >= 10 ||
    authors.some(
      (row) => row.organizationId !== organizationId || (row.userId ?? row.owner) !== author.userId,
    )
  )
    return;
  const ids = authors.filter((row) => row.owner).map((row) => row.id);
  if (!ids.length) return;
  const eligible = await db
    .select({
      actorId: actors.entityId,
      homeDeviceId: userAgents.homeDeviceId,
      name: userAgents.name,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .where(
      and(
        liveAgentMember(message.conversationId),
        inArray(actors.entityId, ids),
        eq(userAgents.userId, author.userId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        visibleConversations(db, { organizationId, userId: author.userId }),
      ),
    )
    .orderBy(actors.entityId);
  if (eligible.length !== ids.length) return { kind: "blocked" as const, agents: eligible };
  return {
    kind: eligible.length === 1 ? ("direct" as const) : ("decide" as const),
    agents: eligible,
  };
}
