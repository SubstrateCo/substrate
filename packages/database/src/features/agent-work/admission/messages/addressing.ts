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
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step } from "../../workflow";
import type { MessageTrigger } from "../admission";
import { delegationOrigin } from "../collaboration";
import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { Clock, Effect } from "effect";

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

export type RoutedMessage = MessageTrigger & {
  addressing?: "blocked" | "decide";
  resolvedPeer?: NonNullable<Awaited<ReturnType<typeof delegationOrigin>>>;
};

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

function threadAgents(
  db: DatabaseExecutor,
  { message, organizationId }: MessageTrigger,
  userId: string,
  match: SQL | undefined,
) {
  return db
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
        match,
        eq(actors.organizationId, organizationId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        visibleConversations(db, { organizationId, userId }),
      ),
    )
    .orderBy(actors.entityId);
}

export const threadAddressEffect = Effect.fn("threadAddressEffect")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  collecting = false,
) {
  const { message, author, organizationId, conversationKind } = trigger;
  if (conversationKind !== "channel" && conversationKind !== "group") return;
  if (message.replyToMessageId) return;
  if (mentionedAgents(message.body).size > 0) return;
  const text = addressedText(message.body).slice(0, 1024);
  if (author.kind === "agent") {
    const { threadId } = message;
    if (!threadId || !message.originTurnId || !text) return;
    const now = new Date(yield* Clock.currentTimeMillis);
    const origin = yield* step(() =>
      delegationOrigin(
        db,
        organizationId,
        author.actorEntityId,
        message.originTurnId,
        now,
        collecting ? "publish" : "decision",
      ),
    );
    if (!origin) return;
    // A first handoff needs a mention. Only infer follow-ups between speakers
    // who have already worked on this collaboration in this thread.
    const speakers = db
      .select({ id: agentTurns.agentActorEntityId })
      .from(messagingMessages)
      .innerJoin(agentTurns, eq(agentTurns.id, messagingMessages.originTurnId))
      .where(
        and(
          eq(messagingMessages.conversationId, message.conversationId),
          or(eq(messagingMessages.threadId, threadId), eq(messagingMessages.id, threadId)),
          isNull(messagingMessages.deletedAt),
          eq(agentTurns.agentActorEntityId, messagingMessages.authorActorEntityId),
          eq(agentTurns.collaborationRootTurnId, origin.rootId),
          sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <
              (select created_at, id from ${messagingMessages} where id=${message.id})`,
        ),
      );
    const agents = yield* step(() =>
      threadAgents(
        db,
        trigger,
        origin.ownerUserId,
        and(
          ne(actors.entityId, author.actorEntityId),
          eq(userAgents.userId, origin.ownerUserId),
          inArray(actors.entityId, speakers),
          sql`exists (select 1 from ${messagingParticipants} sender
          where sender.conversation_id=${message.conversationId}
            and sender.actor_entity_id=${author.actorEntityId} and sender.left_at is null)`,
        ),
      ).limit(maxCandidates + 1),
    );
    if (
      !agents.length ||
      agents.length > maxCandidates ||
      !agents.some((agent) => agent.proactiveEnabled && agent.homeDeviceId)
    )
      return;
    return { kind: "decide" as const, agents, shared: false, origin };
  }
  // Count all authors before eligibility checks. A departed participant must never
  // turn a shared conversation into a direct instruction to the last agent left.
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
    threadAgents(
      db,
      trigger,
      author.userId,
      or(inArray(actors.entityId, ids), sql`strpos(lower(${text}), lower(${userAgents.name})) > 0`),
    ),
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
