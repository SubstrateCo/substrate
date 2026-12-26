import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../../core/executor";
import { hasThreadDiscussions } from "../../../messaging/access";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import type { ConversationRoute } from "../../subscriptions/events/message-match";
import { runWorkflow, step } from "../../workflow";
import { lockedWorkspaces, type MessageTrigger } from "../admission";
import {
  addressedText,
  mentionedAgents,
  namesAgent,
  threadAddressEffect,
  type DelegationOrigin,
  type ThreadAgent,
} from "./addressing";
import {
  bareAgentMention,
  clearPriorPendingFragments,
  collectPendingFragments,
  hasLaterFragmentSql,
  type MessageRow,
} from "./fragments";
import { executeMessageRoutePlanEffect, type MessageRoutePlan } from "./route-plan";
import { and, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { Effect } from "effect";

export type AddressPacket = {
  senderKind?: "agent";
  agents: string[];
  relationships?: ("own" | "colleague")[];
  owners?: string[];
  unavailable?: number[];
  focused?: number[];
  named?: number[];
  context: { speaker: number | "sender" | "other"; text: string }[];
  reply: string;
};

type Selection = number | number[] | "multiple" | "none" | "blocked" | "unavailable" | null;

type EvidenceSnapshot = {
  trigger: MessageTrigger;
  owner: string;
  packet: AddressPacket;
  agents: ThreadAgent[];
  messages: MessageRow[];
  origin?: DelegationOrigin;
  sourceThreadOrganizationId?: string;
  preAddressed: string[];
};

function buildAddressPacket(input: {
  senderIsAgent: boolean;
  ownerUserId: string;
  authorActorEntityId: string;
  agents: ThreadAgent[];
  assigned?: string[];
  reply: string;
  priorHistory: MessageRow[];
}): AddressPacket {
  const { senderIsAgent, ownerUserId, authorActorEntityId, agents, assigned, reply, priorHistory } =
    input;
  const mentions = mentionedAgents(reply);
  const named = agents.flatMap((agent, index) =>
    mentions.has(agent.actorId) || namesAgent(reply.slice(0, 1024), agent.name) ? [index] : [],
  );
  const labelMentions = (text: string) =>
    text.replace(/@\[agent:([^\]]+)\]/g, (_, actorId: string) => {
      const target = agents.findIndex((agent) => agent.actorId === actorId);
      return target < 0 ? "@other" : `@agent_${target}`;
    });
  const labeled = labelMentions(reply);
  const packet: AddressPacket = {
    ...(senderIsAgent && { senderKind: "agent" as const }),
    agents: agents.map((agent) => agent.name),
    owners: agents.map((agent) => agent.ownerName),
    unavailable: agents.flatMap((agent, index) =>
      agent.proactiveEnabled && agent.homeDeviceId ? [] : [index],
    ),
    relationships: agents.map((agent) => (agent.ownerUserId === ownerUserId ? "own" : "colleague")),
    focused: agents.flatMap((agent, index) => (assigned?.includes(agent.actorId) ? [index] : [])),
    context: priorHistory.reverse().map((item) => {
      const index = agents.findIndex((agent) => agent.actorId === item.authorActorEntityId);
      const role = item.authorActorEntityId === authorActorEntityId ? "sender" : "other";
      const speaker = index >= 0 ? index : role;
      const body = labelMentions(item.body);
      const text = body.length > 512 ? `${body.slice(0, 255)}…${body.slice(-256)}` : body;
      return { speaker, text };
    }),
    reply: labeled.length > 1024 ? `${labeled.slice(0, 511)}…${labeled.slice(-512)}` : labeled,
  };
  if (named.length > 1 && named.length <= 4) packet.named = named;
  return packet;
}

const evidence = Effect.fn("evidence")(function* (db: DatabaseExecutor, id: string, now: Date) {
  const [row] = yield* step(() =>
    db
      .select({
        message: messagingMessages,
        kind: messagingConversations.kind,
        conversationOrganizationId: messagingConversations.organizationId,
        hasThreadDiscussions: hasThreadDiscussions(),
        userId: sql<string | null>`coalesce(${actors.userId}, ${userAgents.userId})`,
        agent: actors.userAgentId,
      })
      .from(messagingMessages)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingMessages.conversationId),
      )
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .where(
        and(
          eq(messagingMessages.id, id),
          isNull(messagingMessages.deletedAt),
          isNull(messagingMessages.editedAt),
        ),
      ),
  );
  if (!row?.userId) return;
  const { message } = row;
  const trigger = {
    type: "message",
    message,
    author: row.agent
      ? { kind: "agent", actorEntityId: message.authorActorEntityId }
      : { kind: "human", userId: row.userId },
    organizationId: message.authorOrganizationId,
    conversationKind: row.kind,
  } satisfies MessageTrigger;
  const sourceThreadOrganizationId =
    row.kind === "channel" && row.hasThreadDiscussions ? row.conversationOrganizationId : undefined;
  const unresolved = {
    trigger,
    owner: row.userId,
    packet: undefined,
    agents: undefined,
    messages: [message],
    sourceThreadOrganizationId,
    preAddressed: [],
  };
  if (
    now.getTime() - message.createdAt.getTime() > 300_000 ||
    (yield* step(() => lockedWorkspaces(db, now)(trigger.organizationId)))
  )
    return unresolved;
  const threadId = message.threadId ?? message.id;
  const history = yield* step(() =>
    db
      .select()
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.conversationId, message.conversationId),
          sql`((${messagingMessages.createdAt}, ${messagingMessages.id}) <=
            (select created_at, id from ${messagingMessages} where id=${message.id})
            or (${messagingMessages.authorActorEntityId}=${message.authorActorEntityId}
              and ((${messagingMessages.replyToMessageId} is not null and ${messagingMessages.body}=${message.body})
                or ${messagingMessages.body} ~ ${bareAgentMention})))`,
          isNull(messagingMessages.deletedAt),
          or(eq(messagingMessages.threadId, threadId), eq(messagingMessages.id, threadId)),
        ),
      )
      .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
      .limit(9),
  );
  // An explicit targeted resend can replace the same input. Other speakers cannot.
  if (history[0]?.id !== message.id) return;
  const messages = collectPendingFragments(message, history.slice(1));
  const reply = messages
    .map((item) => addressedText(item.body))
    .join("\n")
    .trim();
  if (!reply || (messages.length > 1 && reply.length > 1024)) return unresolved;
  const address = yield* threadAddressEffect(db, {
    ...trigger,
    message: { ...message, body: reply },
  });
  if (address?.kind !== "decide") return unresolved;
  const packet = buildAddressPacket({
    senderIsAgent: Boolean(row.agent),
    ownerUserId: row.userId,
    authorActorEntityId: message.authorActorEntityId,
    agents: address.agents,
    assigned: address.assigned,
    reply,
    priorHistory: history.slice(messages.length),
  });
  const mentions = new Set(messages.flatMap((item) => [...mentionedAgents(item.body)]));
  const preAddressed =
    sourceThreadOrganizationId && mentions.size
      ? (yield* step(() =>
          db
            .select({ userAgentId: actors.userAgentId })
            .from(actors)
            .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
            .where(
              and(
                inArray(actors.entityId, [...mentions]),
                isNotNull(actors.userAgentId),
                eq(userAgents.userId, row.userId!),
              ),
            ),
        )).flatMap((entry) => (entry.userAgentId ? [entry.userAgentId] : []))
      : [];
  return {
    trigger,
    packet,
    agents: address.agents,
    owner: row.userId,
    messages,
    origin: address.origin,
    sourceThreadOrganizationId,
    preAddressed,
  } satisfies EvidenceSnapshot;
});

/** Pure planner converting a revalidated classifier decision into the shared route plan. */
function buildClassifierRoutePlan(
  current: EvidenceSnapshot,
  selected: Selection,
  overhead: { tokens: number; elapsedMs: number } | undefined,
  continuation: boolean,
): MessageRoutePlan {
  if (selected === "blocked") return { kind: "noop" };
  const { messages, agents, trigger, owner, packet, sourceThreadOrganizationId } = current;
  const indices = selected === "multiple" ? packet.named : selected;
  const targets = agents.filter((_, index) =>
    Array.isArray(indices) ? indices.includes(index) : index === indices,
  );
  const peer = trigger.author.kind === "agent";
  const ambient = selected === "none";
  const validTargets =
    targets.length > 0 && targets.every((agent) => agent.proactiveEnabled && agent.homeDeviceId);
  const unresolved = !ambient && !validTargets;
  if (unresolved && peer && !sourceThreadOrganizationId) return { kind: "noop" };

  const own = validTargets ? targets.filter((agent) => agent.ownerUserId === owner) : [];
  const others = validTargets ? targets.filter((agent) => agent.ownerUserId !== owner) : [];
  const directTriggers = unresolved
    ? []
    : messages.flatMap((message, index) => {
        if (ambient) return mentionedAgents(message.body).size ? [] : [{ ...trigger, message }];
        return own.map((agent, recipient) => ({
          ...trigger,
          message,
          implicitActorId: agent.actorId,
          resolvedPeer: current.origin,
          inferred: true,
          continuation,
          overhead: !recipient && !index ? overhead : undefined,
        }));
      });

  const observe = peer || ambient;
  let conversation: ConversationRoute | undefined;
  if (others.length) {
    conversation = {
      kind: "direct",
      actors: new Set(others.map((agent) => agent.actorId)),
      continuation,
      invited: others.map((agent) => ({
        organizationId: trigger.organizationId,
        ownerUserId: agent.ownerUserId,
        userAgentId: agent.userAgentId,
        agentActorEntityId: agent.actorId,
      })),
    };
  } else if (unresolved && !peer) {
    conversation = { kind: "ambient" };
  } else if (observe) {
    conversation = {
      kind: peer && !mentionedAgents(trigger.message.body).size ? "observe" : "ambient",
    };
  }

  return {
    kind: "dispatch",
    organizationId: trigger.organizationId,
    conversationKind: trigger.conversationKind,
    messages,
    writer: {
      actorEntityId: messages[0]!.authorActorEntityId,
      kind: trigger.author.kind,
    },
    senderOwner: owner,
    directTriggers,
    preAddressed: current.preAddressed,
    subscriptions: { sourceThreadOrganizationId, conversation },
  };
}

/** Only the source message is pending. No executable work exists until revalidation. */
export async function claimThreadReply(db: Database, now = new Date()) {
  const claim = await runWorkflow(claimReply(db, now));
  if (!claim) return;
  const { messageId, lease, before, analytics } = claim;
  const complete = (
    selected: Selection,
    finished = new Date(),
    overhead?: { tokens: number; elapsedMs: number },
    continuation = false,
  ) =>
    commit(db, (tx) =>
      runWorkflow(
        completeReply(tx, messageId, lease, before, selected, finished, overhead, continuation),
      ),
    );
  return {
    packet: before?.packet,
    complete,
    analytics,
    messageId,
    sourceIds: before?.messages.map((item) => item.id) ?? [messageId],
    candidateIds: before?.agents?.map((agent) => agent.actorId) ?? [],
  };
}

const claimReply = Effect.fn("claimReply")(function* (db: Database, now: Date) {
  const [next] = yield* step(() =>
    db
      .select({
        id: messagingMessages.id,
        due: messagingMessages.attentionDueAt,
        organizationId: messagingMessages.authorOrganizationId,
        userId: sql<string | null>`coalesce(${actors.userId}, ${userAgents.userId})`,
      })
      .from(messagingMessages)
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .where(and(lte(messagingMessages.attentionDueAt, now), sql`not ${hasLaterFragmentSql}`))
      .orderBy(messagingMessages.attentionDueAt)
      .limit(1),
  );
  if (!next?.due || !next.userId) return;
  const lease = new Date(now.getTime() + 30_000);
  const due = next.due;
  const [claimed] = yield* step(() =>
    db
      .update(messagingMessages)
      .set({ attentionDueAt: lease })
      .where(and(eq(messagingMessages.id, next.id), eq(messagingMessages.attentionDueAt, due)))
      .returning({ id: messagingMessages.id }),
  );
  if (!claimed) return;
  const before = yield* evidence(db, next.id, now);
  const analytics = {
    id: crypto.randomUUID(),
    userId: next.userId,
    organizationId: next.organizationId,
  };
  return { before, lease, analytics, messageId: next.id };
});

function sameEvidenceSnapshot(before: EvidenceSnapshot, current: EvidenceSnapshot) {
  return (
    current.trigger.message.conversationId === before.trigger.message.conversationId &&
    current.trigger.message.threadId === before.trigger.message.threadId &&
    JSON.stringify([current.packet, current.agents, current.messages.map((item) => item.id)]) ===
      JSON.stringify([before.packet, before.agents, before.messages.map((item) => item.id)])
  );
}

const completeReply = Effect.fn("completeReply")(function* (
  tx: DatabaseExecutor,
  messageId: string,
  lease: Date,
  before: Effect.Success<ReturnType<typeof evidence>>,
  selected: Selection,
  finished: Date,
  overhead?: { tokens: number; elapsedMs: number },
  continuation = false,
) {
  if (finished >= lease) return "stale" as const;
  const [owned] = yield* step(() =>
    tx
      .update(messagingMessages)
      .set({
        attentionDueAt: sql`case when ${hasLaterFragmentSql} then ${finished.toISOString()}::timestamptz else null end`,
      })
      .where(and(eq(messagingMessages.id, messageId), eq(messagingMessages.attentionDueAt, lease)))
      .returning({ due: messagingMessages.attentionDueAt }),
  );
  if (!owned || owned.due) return "stale" as const;
  if (!before) {
    yield* step(() => clearPriorPendingFragments(tx, messageId));
    return "stale" as const;
  }
  if (!before.packet) {
    yield* step(() => clearPriorPendingFragments(tx, messageId));
    return "quiet" as const;
  }
  const current = yield* evidence(tx, messageId, finished);
  if (!current) {
    yield* step(() => clearPriorPendingFragments(tx, messageId));
    return "stale" as const;
  }
  if (!current.packet || !sameEvidenceSnapshot(before, current)) {
    yield* step(() => clearPriorPendingFragments(tx, messageId));
    return "quiet" as const;
  }

  if (current.messages.length > 1)
    yield* step(() =>
      tx
        .update(messagingMessages)
        .set({ attentionDueAt: null })
        .where(
          inArray(
            messagingMessages.id,
            current.messages.slice(0, -1).map((item) => item.id),
          ),
        ),
    );

  const plan = buildClassifierRoutePlan(current, selected, overhead, continuation);
  const hints = yield* executeMessageRoutePlanEffect(tx, plan, finished);
  for (const hint of hints) effectsFor(tx).hint(hint);
  return hints.length ? ("admitted" as const) : ("quiet" as const);
});
