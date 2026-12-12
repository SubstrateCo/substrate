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
import { runWorkflow, step } from "../../workflow";
import type { MessageTrigger } from "../admission";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

/** A reference in quoted history or a code example is not an instruction. */
export function addressedText(body: string) {
  let fence: string | undefined;
  return body
    .split("\n")
    .flatMap((line) => {
      const text = line.trimStart();
      const marker = /^(`{3,}|~{3,})/.exec(text)?.[0];
      if (fence) {
        if (marker?.startsWith(fence) && !text.slice(marker.length).trim()) fence = undefined;
        return [];
      }
      if (marker) {
        fence = marker;
        return [];
      }
      if (text.startsWith(">")) return [];
      return [line.replace(/(`+).*?\1/g, " ")];
    })
    .join("\n")
    .trim();
}

export function mentionedAgents(body: string) {
  return new Set(
    messageReferences(addressedText(body))
      .filter((reference) => reference.kind === "agent")
      .map((reference) => reference.id),
  );
}

export type RoutedMessage = MessageTrigger & { addressing?: "blocked" | "decide" };

const maxCandidates = 32;

export function threadAddress(db: DatabaseExecutor, trigger: MessageTrigger) {
  return runWorkflow(threadAddressEffect(db, trigger));
}

export const threadAddressEffect = Effect.fn("threadAddressEffect")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
) {
  const { message, author, organizationId, conversationKind } = trigger;
  if (conversationKind !== "channel" && conversationKind !== "group") return;
  if (message.replyToMessageId) return;
  if (author.kind !== "human" || !message.threadId || mentionedAgents(message.body).size > 0)
    return;
  // Count all authors before eligibility checks. A departed participant must never
  // turn a shared conversation into a direct instruction to the last agent left.
  const threadId = message.threadId;
  const authors = yield* step(() =>
    db
      .selectDistinct({
        id: actors.entityId,
        userId: actors.userId,
        owner: userAgents.userId,
        organizationId: actors.organizationId,
        hasAgentMember: sql<boolean>`exists (
        select 1 from ${messagingParticipants} p join ${actors} member on member.entity_id=p.actor_entity_id
        where p.conversation_id=${message.conversationId} and member.type='agent'
      )`,
      })
      .from(messagingMessages)
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .where(
        and(
          eq(messagingMessages.conversationId, message.conversationId),
          sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <=
          (select current_reply.created_at, current_reply.id from ${messagingMessages} current_reply
           where current_reply.id = ${message.id})`,
          or(eq(messagingMessages.id, threadId), eq(messagingMessages.threadId, threadId)),
        ),
      ),
  );
  if (!authors[0]?.hasAgentMember && !authors.some((row) => row.owner))
    return { kind: "human-only" as const, agents: [] };
  if (authors.some((row) => row.organizationId !== organizationId)) return;
  const shared = authors.some((row) => (row.userId ?? row.owner) !== author.userId);
  const ids = authors.filter((row) => row.owner).map((row) => row.id);
  if (!ids.length) return;
  // Do not truncate the candidate list or let an oversized decision fall through to follows.
  if (ids.length > maxCandidates) return { kind: "blocked" as const, agents: [] };
  const eligible = yield* step(() =>
    db
      .select({
        actorId: actors.entityId,
        ownerUserId: userAgents.userId,
        homeDeviceId: userAgents.homeDeviceId,
        proactiveEnabled: userAgents.proactiveEnabled,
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
          eq(actors.organizationId, organizationId),
          eq(userAgents.enabled, true),
          isNull(userAgents.deletedAt),
          visibleConversations(db, { organizationId, userId: author.userId }),
        ),
      )
      .orderBy(actors.entityId),
  );
  const decide = shared || ids.length > 1;
  if (
    eligible.length !== ids.length ||
    (decide && eligible.some((agent) => !agent.homeDeviceId)) ||
    (decide && !eligible.some((agent) => agent.proactiveEnabled))
  )
    return { kind: "blocked" as const, agents: eligible };
  return {
    kind: decide ? ("decide" as const) : ("direct" as const),
    shared,
    agents: eligible,
  };
});
