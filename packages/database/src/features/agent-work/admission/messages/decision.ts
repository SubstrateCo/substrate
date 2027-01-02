import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../../core/executor";
import { hasThreadDiscussions } from "../../../messaging/access";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import type { ConversationRoute, RoutedMessageRow } from "../../subscriptions/events/message-match";
import { conversationSubscribed } from "../../subscriptions/events/writer-columns";
import { runWorkflow, step } from "../../workflow";
import { workspaceLocks, type MessageTrigger } from "../admission";
import {
  addressedText,
  mentionedAgents,
  namesAgent,
  parseAddressedBody,
  threadAddressEffect,
  type DelegationOrigin,
  type ThreadAgent,
} from "./addressing";
import {
  clearPriorPendingFragments,
  collectPendingFragments,
  fragmentPattern,
  hasLaterFragmentSql,
} from "./fragments";
import { dispatchMessageEffects } from "./router";
import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { Effect, Predicate } from "effect";
import { isDeepStrictEqual } from "node:util";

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

type Selection = ReadonlyMap<number, "new" | "continue"> | "none" | "blocked" | null;

type EvidenceSnapshot = {
  trigger: MessageTrigger;
  owner: string;
  packet: AddressPacket;
  agents: ThreadAgent[];
  messages: RoutedMessageRow[];
  mentions: ReadonlySet<string>;
  subscribed: boolean;
  origin?: DelegationOrigin;
  sourceThreadOrganizationId?: string;
};

const bareAgentMention = "^(@\\[agent:[^]]+\\]\\s*)+$";
const evidencePageSize = 9;

function buildAddressPacket(input: {
  senderIsAgent: boolean;
  ownerUserId: string;
  authorActorEntityId: string;
  agents: ThreadAgent[];
  assigned?: string[];
  reply: string;
  mentions: ReadonlySet<string>;
  priorHistory: RoutedMessageRow[];
}): AddressPacket {
  const {
    senderIsAgent,
    ownerUserId,
    authorActorEntityId,
    agents,
    assigned,
    reply,
    mentions,
    priorHistory,
  } = input;
  const agentIndex = new Map(agents.map((agent, index) => [agent.actorId, index]));
  const assignedSet = assigned?.length ? new Set(assigned) : undefined;
  const named = agents.flatMap((agent, index) =>
    mentions.has(agent.actorId) || namesAgent(reply.slice(0, 1024), agent.name) ? [index] : [],
  );
  const labelMentions = (text: string) =>
    text.replace(/@\[agent:([^\]]+)\]/g, (_, actorId: string) => {
      const target = agentIndex.get(actorId);
      return target === undefined ? "@other" : `@agent_${target}`;
    });
  const labeled = labelMentions(reply);
  const packet: AddressPacket = {
    ...(senderIsAgent && { senderKind: "agent" as const }),
    agents: agents.map((agent) => agent.name),
    owners: agents.map((agent) => agent.ownerName),
    unavailable: agents.flatMap((agent, index) => (agent.available ? [] : [index])),
    relationships: agents.map((agent) => (agent.ownerUserId === ownerUserId ? "own" : "colleague")),
    focused: assignedSet
      ? agents.flatMap((agent, index) => (assignedSet.has(agent.actorId) ? [index] : []))
      : [],
    context: priorHistory.toReversed().map((item) => {
      const role = item.authorActorEntityId === authorActorEntityId ? "sender" : "other";
      const speaker = agentIndex.get(item.authorActorEntityId) ?? role;
      const body = labelMentions(item.body);
      const text = body.length > 512 ? `${body.slice(0, 255)}…${body.slice(-256)}` : body;
      return { speaker, text };
    }),
    reply: labeled.length > 1024 ? `${labeled.slice(0, 511)}…${labeled.slice(-512)}` : labeled,
  };
  if (named.length > 1 && named.length <= 4) packet.named = named;
  return packet;
}

const unresolvedEvidence = { packet: undefined } as const;

const evidence = Effect.fn("evidence")(function* (
  db: DatabaseExecutor,
  id: string,
  now: Date,
  locked: ReturnType<typeof workspaceLocks>,
) {
  const [row] = yield* step(() =>
    db
      .select({
        message: messagingMessages,
        kind: messagingConversations.kind,
        conversationOrganizationId: messagingConversations.organizationId,
        hasThreadDiscussions: hasThreadDiscussions(),
        subscribed: conversationSubscribed(),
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
  if (
    now.getTime() - message.createdAt.getTime() > 300_000 ||
    (yield* locked(trigger.organizationId))
  )
    return unresolvedEvidence;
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
      .limit(evidencePageSize),
  );
  // An explicit targeted resend can replace the same input. Other speakers cannot.
  if (history[0]?.id !== message.id) return;
  const messages = collectPendingFragments(message, history.slice(1));
  let pageLength = history.length;
  // A full context page is not proof that the pending request starts on that page.
  while (
    pageLength === evidencePageSize &&
    messages.length === history.length &&
    fragmentPattern.test(messages[0]!.body)
  ) {
    const oldest = history.at(-1)!;
    const page = yield* step(() =>
      db
        .select()
        .from(messagingMessages)
        .where(
          and(
            eq(messagingMessages.conversationId, message.conversationId),
            or(eq(messagingMessages.threadId, threadId), eq(messagingMessages.id, threadId)),
            isNull(messagingMessages.deletedAt),
            sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <
              (select created_at, id from ${messagingMessages} where id = ${oldest.id})`,
          ),
        )
        .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
        .limit(evidencePageSize),
    );
    pageLength = page.length;
    history.push(...page);
    const predecessors = collectPendingFragments(oldest, page);
    messages.unshift(...predecessors.slice(0, -1));
  }
  const reply = messages
    .map((item) => addressedText(item.body))
    .join("\n")
    .trim();
  if (!reply || (messages.length > 1 && reply.length > 1024)) return unresolvedEvidence;
  const parsed = parseAddressedBody(reply);
  const address = yield* threadAddressEffect(
    db,
    { ...trigger, message: { ...message, body: reply } },
    false,
    parsed,
  );
  if (address?.kind !== "decide") return unresolvedEvidence;
  const packet = buildAddressPacket({
    senderIsAgent: Boolean(row.agent),
    ownerUserId: row.userId,
    authorActorEntityId: message.authorActorEntityId,
    agents: address.agents,
    assigned: address.assigned,
    reply,
    mentions: parsed.mentions,
    priorHistory: history.slice(messages.length),
  });
  return {
    trigger,
    packet,
    agents: address.agents,
    owner: row.userId,
    messages,
    mentions: parsed.mentions,
    subscribed: row.subscribed,
    origin: address.origin,
    sourceThreadOrganizationId:
      row.kind === "channel" && row.hasThreadDiscussions
        ? row.conversationOrganizationId
        : undefined,
  } satisfies EvidenceSnapshot;
});

/** Only the source message is pending. No executable work exists until revalidation. */
export async function claimThreadReply(db: Database, now = new Date()) {
  const claim = await runWorkflow(claimReply(db, now));
  if (!claim) return;
  const { messageId, lease, before, analytics } = claim;
  const complete = (
    selected: Selection | number,
    finished = new Date(),
    overhead?: { tokens: number; elapsedMs: number },
  ) =>
    commit(db, (tx) =>
      runWorkflow(
        completeReply(
          tx,
          messageId,
          lease,
          before,
          Predicate.isNumber(selected) ? new Map([[selected, "new"]]) : selected,
          finished,
          overhead,
        ),
      ),
    );
  return {
    packet: before?.packet,
    complete,
    analytics,
    messageId,
    sourceIds: before?.packet ? before.messages.map((item) => item.id) : [messageId],
    candidateIds: before?.packet ? before.agents.map((agent) => agent.actorId) : [],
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
  const before = yield* evidence(db, next.id, now, workspaceLocks(db, now));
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
    isDeepStrictEqual(
      [current.packet, current.agents, current.messages.map((item) => item.id)],
      [before.packet, before.agents, before.messages.map((item) => item.id)],
    )
  );
}

const completeReply = Effect.fn("completeReply")(function* (
  tx: DatabaseExecutor,
  messageId: string,
  lease: Date,
  before: Effect.Success<ReturnType<typeof evidence>>,
  selected: Selection,
  finished: Date,
  overhead: { tokens: number; elapsedMs: number } | undefined,
) {
  if (finished >= lease) return "stale" as const;
  const [owned] = yield* step(() =>
    tx
      .update(messagingMessages)
      .set({
        attentionDueAt: sql`case when ${hasLaterFragmentSql} then ${finished.toISOString()}::timestamptz else null end`,
      })
      .where(and(eq(messagingMessages.id, messageId), eq(messagingMessages.attentionDueAt, lease)))
      .returning({
        due: messagingMessages.attentionDueAt,
        body: messagingMessages.body,
        threadId: messagingMessages.threadId,
      }),
  );
  if (!owned || owned.due) return "stale" as const;

  const locked = workspaceLocks(tx, finished);
  const current = before?.packet ? yield* evidence(tx, messageId, finished, locked) : undefined;
  if (!before?.packet || !current?.packet || !sameEvidenceSnapshot(before, current)) {
    if (owned.threadId && fragmentPattern.test(owned.body))
      yield* step(() => clearPriorPendingFragments(tx, messageId));
    return !before || (Boolean(before.packet) && !current)
      ? ("stale" as const)
      : ("quiet" as const);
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

  if (selected === "blocked") return "quiet" as const;

  const { messages, agents, trigger, owner, mentions, subscribed, sourceThreadOrganizationId } =
    current;
  const targets = agents.flatMap((agent, index) => {
    const action = selected && selected !== "none" && selected.get(index);
    return action ? [{ ...agent, continuation: action === "continue" }] : [];
  });
  const peer = trigger.author.kind === "agent";
  const ambient = selected === "none";
  const validTargets = targets.length > 0 && targets.every((agent) => agent.available);
  const unresolved = !ambient && !validTargets;
  if (unresolved && peer && !sourceThreadOrganizationId) return "quiet" as const;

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
          resolvedAgent: {
            actorId: agent.actorId,
            organizationId: trigger.organizationId,
            userAgentId: agent.userAgentId,
            ownerUserId: agent.ownerUserId,
          },
          resolvedPeer: current.origin,
          inferred: true,
          continuation: agent.continuation,
          overhead: !recipient && !index ? overhead : undefined,
        }));
      });

  let conversation: ConversationRoute | undefined;
  if (others.length) {
    conversation = {
      kind: "direct",
      actors: new Set(others.map((agent) => agent.actorId)),
      continuingActors: new Set(
        others.filter((agent) => agent.continuation).map((agent) => agent.actorId),
      ),
      invited: others.map((agent) => ({
        organizationId: trigger.organizationId,
        ownerUserId: agent.ownerUserId,
        userAgentId: agent.userAgentId,
        agentActorEntityId: agent.actorId,
      })),
    };
  } else if (subscribed) {
    if (unresolved && !peer) {
      conversation = { kind: "ambient" };
    } else if (peer || ambient) {
      conversation = {
        kind: peer && !mentionedAgents(trigger.message.body).size ? "observe" : "ambient",
      };
    }
  }

  const preAddressed =
    sourceThreadOrganizationId && mentions.size
      ? (yield* step(() =>
          tx
            .select({ userAgentId: userAgents.id })
            .from(actors)
            .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
            .where(and(inArray(actors.entityId, [...mentions]), eq(userAgents.userId, owner))),
        )).map((entry) => entry.userAgentId)
      : undefined;

  const hints = yield* dispatchMessageEffects(tx, {
    organizationId: trigger.organizationId,
    messages,
    writer: { actorEntityId: messages[0]!.authorActorEntityId, kind: trigger.author.kind },
    senderOwner: owner,
    directTriggers,
    preAddressed,
    sourceThreadOrganizationId,
    conversation,
    at: finished,
    locked,
  });
  for (const hint of hints) effectsFor(tx).hint(hint);
  return hints.length ? ("admitted" as const) : ("quiet" as const);
});
