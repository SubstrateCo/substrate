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

export function namesAgent(text: string, name: string) {
  const literal = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    !!literal && new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, "iu").test(text)
  );
}

export function threadAddress(db: DatabaseExecutor, trigger: MessageTrigger) {
  return runWorkflow(threadAddressEffect(db, trigger));
}

export const threadAddressEffect = Effect.fn("threadAddressEffect")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  collecting = false,
) {
  const { message, author, organizationId, conversationKind } = trigger;
  if (conversationKind !== "channel" && conversationKind !== "group") return;
  if (message.replyToMessageId) return;
  if (author.kind !== "human" || mentionedAgents(message.body).size > 0) return;
  // Count all authors before eligibility checks. A departed participant must never
  // turn a shared conversation into a direct instruction to the last agent left.
  const text = addressedText(message.body).slice(0, 1024);
  const threadId = message.threadId ?? message.id;
  const authors = !message.threadId
    ? []
    : yield* step(() =>
        db
          .selectDistinct({
            id: actors.entityId,
            userId: actors.userId,
            owner: userAgents.userId,
            organizationId: actors.organizationId,
            pendingFragment: sql<boolean>`bool_or(
          ${actors.userId} = ${author.userId}
          and ${messagingMessages.id} <> ${message.id}
          and ${messagingMessages.attentionDueAt} is not null
          and ${messagingMessages.createdAt} >= ${message.createdAt.toISOString()}::timestamptz - interval '2 seconds'
        ) over ()`,
            present: sql<boolean>`exists (
          select 1 from ${messagingParticipants} p where p.conversation_id=${message.conversationId}
          and p.actor_entity_id=${actors.entityId} and p.left_at is null
        )`,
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
  if (message.threadId && !authors[0]?.hasAgentMember && !authors.some((row) => row.owner))
    return { kind: "human-only" as const, agents: [] };
  if (authors.some((row) => row.organizationId !== organizationId)) return;
  const shared = authors.some((row) => (row.userId ?? row.owner) !== author.userId);
  const ids = authors.filter((row) => row.owner && row.present).map((row) => row.id);
  if (collecting && authors[0]?.pendingFragment)
    return { kind: "decide" as const, agents: [], shared };
  // Do not truncate the candidate list or let an oversized decision fall through to follows.
  if (ids.length > maxCandidates) return { kind: "blocked" as const, agents: [] };
  const members = yield* step(() =>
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
          or(
            inArray(actors.entityId, ids),
            sql`strpos(lower(${text}), lower(${userAgents.name})) > 0`,
          ),
          eq(actors.organizationId, organizationId),
          eq(userAgents.enabled, true),
          isNull(userAgents.deletedAt),
          visibleConversations(db, { organizationId, userId: author.userId }),
        ),
      )
      .orderBy(actors.entityId),
  );
  const eligible = members.filter(
    (agent) => ids.includes(agent.actorId) || namesAgent(text, agent.name),
  );
  if (!eligible.length && !ids.length) return;
  const soleParticipant =
    ids.length === 1 && eligible.length === 1 && !authors.some((row) => row.owner && !row.present);
  const decide = shared || !soleParticipant;
  const unavailable =
    decide &&
    (eligible.some((agent) => !agent.homeDeviceId) ||
      !eligible.some((agent) => agent.proactiveEnabled));
  if (
    eligible.length > maxCandidates ||
    ids.some((id) => !eligible.some((agent) => agent.actorId === id)) ||
    unavailable
  )
    return { kind: "blocked" as const, agents: eligible };
  return {
    kind: decide ? ("decide" as const) : ("direct" as const),
    shared,
    agents: eligible,
  };
});
