import { actors } from "../../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../../core/actors/user-agents.schema";
import { user } from "../../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messageReferences } from "../../../../core/text/references";
import { liveAgentMember, visibleConversations } from "../../../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../../messaging/schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentRequests } from "../../requests/requests.schema";
import { agentSubscriptions } from "../../subscriptions/subscriptions.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step } from "../../workflow";
import type { MessageTrigger } from "../admission";
import { delegationOrigin } from "../collaboration";
import {
  acknowledgment,
  continuationIntent,
  fragment,
  recentAssignment,
  shortAddress,
} from "./focus";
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

export function mentionsPerson(body: string) {
  return messageReferences(addressedText(body)).some((ref) => ref.kind === "person");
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
      ownerName: user.name,
      homeDeviceId: userAgents.homeDeviceId,
      proactiveEnabled: userAgents.proactiveEnabled,
      name: userAgents.name,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(userAgents, and(eq(userAgents.id, actors.userAgentId), harnessAgent))
    .innerJoin(user, eq(user.id, userAgents.userId))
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
  if (author.kind === "human" && message.threadId && acknowledgment(text))
    return { kind: "ambient" as const, agents: [] };
  const personMention = mentionsPerson(message.body);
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
        message.requestId,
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
    // Only the peer whose actual subscription input started this exchange can
    // receive a callback. Require a live follow in the reverse direction too.
    const callback =
      !origin.held &&
      sql`exists (
      select 1 from ${agentWorkItems} w
      join ${agentSubscriptions} incoming on incoming.id=(w.source_ref->>'subscriptionId')::uuid
      join lateral jsonb_array_elements_text(w.source_ref->'messageIds') source on true
      join ${messagingMessages} m on m.id=source.value::uuid
      join ${agentSubscriptions} reverse_follow on reverse_follow.agent_actor_entity_id=${actors.entityId}
      where w.turn_id=${message.originTurnId} and w.source='subscription_event' and w.agent_hops>0
        and w.agent_actor_entity_id=${author.actorEntityId} and w.status in ('submitted','consumed')
        and incoming.automatic_slot is not null and incoming.scope_thread_id=${threadId}
        and incoming.status='active' and incoming.expires_at>now()
        and incoming.revision=(w.source_ref->>'revision')::integer
        and m.author_actor_entity_id=${actors.entityId} and m.conversation_id=${message.conversationId}
        and m.thread_id=${threadId} and m.deleted_at is null and m.edited_at is null
        and reverse_follow.automatic_slot is not null and reverse_follow.scope_thread_id=${threadId}
        and reverse_follow.status='active' and reverse_follow.expires_at>now()
    )`;
    const agents = yield* step(() =>
      threadAgents(
        db,
        trigger,
        origin.ownerUserId,
        and(
          ne(actors.entityId, author.actorEntityId),
          or(
            !origin.approvedOnly
              ? and(
                  eq(userAgents.userId, origin.ownerUserId),
                  inArray(actors.entityId, speakers),
                  message.requestId
                    ? sql`not exists (select 1 from ${agentRequests} approval
                  where approval.id=${message.requestId} and approval.turn_id=${message.originTurnId}
                    and approval.kind='proposal')`
                    : undefined,
                )
              : undefined,
            callback ? and(ne(userAgents.userId, origin.ownerUserId), callback) : sql`false`,
          ),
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
            kind: userAgents.kind,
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
  const ids = authors.filter((row) => row.kind === "harness" && row.present).map((row) => row.id);
  if (collecting && authors[0]?.pendingFragment && fragment.test(message.body))
    return { kind: "decide" as const, agents: [], shared };
  // Do not truncate the candidate list or let an oversized decision fall through to follows.
  if (ids.length > maxCandidates) return { kind: "blocked" as const, agents: [] };
  const recent = message.threadId
    ? yield* step(() => recentAssignment(db, trigger, author.userId))
    : [];
  const assigned = recent.map((entry) => entry.actor);
  const intent = continuationIntent(addressedText(message.body));
  const alias = shortAddress(text);
  const members = yield* step(() =>
    threadAgents(
      db,
      trigger,
      author.userId,
      or(
        inArray(actors.entityId, [...ids, ...assigned]),
        sql`strpos(lower(${text}), lower(${userAgents.name})) > 0`,
      ),
    ),
  );
  const includeAssignment = ids.length > 0 || intent === "supplement" || assigned.length > 1;
  const eligible = members.filter(
    (agent) =>
      ids.includes(agent.actorId) ||
      (includeAssignment && assigned.includes(agent.actorId)) ||
      namesAgent(text, agent.name),
  );
  if (eligible.length > maxCandidates) return { kind: "blocked" as const, agents: [] };
  const aliases = alias
    ? eligible.filter((agent) => agent.name.toLowerCase().split(/\s+/).includes(alias))
    : [];
  const named = eligible.filter((agent) => namesAgent(text, agent.name));
  const uniqueAlias = !shared && !named.length && aliases.length === 1 ? aliases[0] : undefined;
  if (!personMention && uniqueAlias?.proactiveEnabled && uniqueAlias.homeDeviceId)
    return { kind: "direct" as const, agents: aliases, inferred: true, shared };
  const focus = eligible.find((agent) => agent.actorId === assigned[0]);
  const available = assigned.length === 1 && focus?.proactiveEnabled && focus.homeDeviceId;
  const continuation = intent === "supplement" || (recent[0]?.answered && intent === "follow-up");
  const redirect = [...named, ...aliases].some((agent) => agent !== focus);
  const solo = ids.length === 1 && ids[0] === focus?.actorId && !shared;
  const useFocus = continuation && !redirect && !solo;
  if (!personMention && available && useFocus)
    return { kind: "direct" as const, agents: [focus], inferred: true, continuation: true, shared };
  if (!eligible.length && !ids.length) return;
  const soleParticipant =
    ids.length === 1 && eligible.length === 1 && !authors.some((row) => row.owner && !row.present);
  const decide = personMention || shared || !soleParticipant;
  const unavailable =
    decide && !eligible.some((agent) => agent.proactiveEnabled && agent.homeDeviceId);
  if (ids.some((id) => !eligible.some((agent) => agent.actorId === id)) || unavailable)
    return { kind: "blocked" as const, agents: eligible };
  return {
    kind: decide ? ("decide" as const) : ("direct" as const),
    shared,
    assigned,
    agents: eligible,
  };
});
