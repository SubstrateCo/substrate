import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../../core/executor";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { runWorkflow, step } from "../../workflow";
import { admitEffect, lockedWorkspaces, type MessageTrigger } from "../admission";
import { addressedText, namesAgent, threadAddressEffect } from "./addressing";
import { bareAgentMention, fragment } from "./focus";
import { admitConversationMessages } from "./router";
import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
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

type Selection = number | number[] | "multiple" | "none" | "unavailable" | null;

// Keep older fragments pending until the newest decision commits, including during lease recovery.
const laterFragment = sql`exists (
  select 1 from ${messagingMessages} newer
  where newer.thread_id = ${messagingMessages.threadId}
    and newer.conversation_id = ${messagingMessages.conversationId}
    and newer.author_actor_entity_id = ${messagingMessages.authorActorEntityId}
    and newer.origin_turn_id is not distinct from ${messagingMessages.originTurnId}
    and newer.attention_due_at is not null
    and newer.body ~* ${fragment.source}
    and not exists (
      select 1 from ${messagingMessages} between_posts
      where between_posts.thread_id=newer.thread_id and between_posts.deleted_at is null
        and (between_posts.created_at,between_posts.id)>(${messagingMessages.createdAt},${messagingMessages.id})
        and (between_posts.created_at,between_posts.id)<(newer.created_at,newer.id)
        and (between_posts.author_actor_entity_id<>newer.author_actor_entity_id
          or between_posts.attention_due_at is null or between_posts.body !~* ${fragment.source})
    )
    and (newer.created_at, newer.id) > (${messagingMessages.createdAt}, ${messagingMessages.id})
    and newer.created_at <= ${messagingMessages.createdAt} + interval '2 seconds'
)`;

const evidence = Effect.fn("evidence")(function* (db: DatabaseExecutor, id: string, now: Date) {
  const [row] = yield* step(() =>
    db
      .select({
        message: messagingMessages,
        kind: messagingConversations.kind,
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
  const unresolved = {
    trigger,
    owner: row.userId,
    packet: undefined,
    agents: undefined,
    messages: [message],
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
  const messages = [message];
  for (const prior of history.slice(1)) {
    if (!fragment.test(messages[0]!.body)) break;
    if (!prior.attentionDueAt || prior.editedAt || prior.threadId !== message.threadId) break;
    if (
      prior.authorActorEntityId !== message.authorActorEntityId ||
      prior.originTurnId !== message.originTurnId ||
      message.createdAt.getTime() - prior.createdAt.getTime() > 2_000
    )
      break;
    messages.unshift(prior);
  }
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
  const named = address.agents.flatMap((agent, index) =>
    namesAgent(reply.slice(0, 1024), agent.name) ? [index] : [],
  );
  const packet: AddressPacket = {
    ...(row.agent && { senderKind: "agent" as const }),
    agents: address.agents.map((agent) => agent.name),
    owners: address.agents.map((agent) => agent.ownerName),
    unavailable: address.agents.flatMap((agent, index) =>
      agent.proactiveEnabled && agent.homeDeviceId ? [] : [index],
    ),
    relationships: address.agents.map((agent) =>
      agent.ownerUserId === row.userId ? "own" : "colleague",
    ),
    focused: address.agents.flatMap((agent, index) =>
      address.assigned?.includes(agent.actorId) ? [index] : [],
    ),
    context: history
      .slice(messages.length)
      .reverse()
      .map((item) => {
        const index = address.agents.findIndex(
          (agent) => agent.actorId === item.authorActorEntityId,
        );
        const role = item.authorActorEntityId === message.authorActorEntityId ? "sender" : "other";
        const speaker = index >= 0 ? index : role;
        const body = item.body.replace(/@\[agent:([^\]]+)\]/g, (_, actorId: string) => {
          const target = address.agents.findIndex((agent) => agent.actorId === actorId);
          return target < 0 ? "@other" : `@agent_${target}`;
        });
        const text = body.length > 512 ? `${body.slice(0, 255)}…${body.slice(-256)}` : body;
        return { speaker, text };
      }),
    reply: reply.length > 1024 ? `${reply.slice(0, 511)}…${reply.slice(-512)}` : reply,
  };
  if (named.length > 1 && named.length <= 4) packet.named = named;
  return {
    trigger,
    packet,
    agents: address.agents,
    owner: row.userId,
    messages,
    origin: address.origin,
  };
});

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
      .where(and(lte(messagingMessages.attentionDueAt, now), sql`not ${laterFragment}`))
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
        attentionDueAt: sql`case when ${laterFragment} then ${finished.toISOString()}::timestamptz else null end`,
      })
      .where(and(eq(messagingMessages.id, messageId), eq(messagingMessages.attentionDueAt, lease)))
      .returning({ due: messagingMessages.attentionDueAt }),
  );
  if (!owned || owned.due || !before) return "stale" as const;
  const current = before.packet && (yield* evidence(tx, messageId, finished));
  if (before.packet && !current) return "stale" as const;
  const sameThread =
    current?.trigger.message.conversationId === before.trigger.message.conversationId &&
    current.trigger.message.threadId === before.trigger.message.threadId;
  if (
    current?.packet &&
    sameThread &&
    JSON.stringify([current.packet, current.agents, current.messages.map((item) => item.id)]) ===
      JSON.stringify([before.packet, before.agents, before.messages.map((item) => item.id)])
  ) {
    const { messages, agents, trigger, owner, packet } = current;
    if (messages.length > 1)
      yield* step(() =>
        tx
          .update(messagingMessages)
          .set({ attentionDueAt: null })
          .where(
            inArray(
              messagingMessages.id,
              messages.slice(0, -1).map((item) => item.id),
            ),
          ),
      );
    const indices = selected === "multiple" ? packet.named : selected;
    const targets = agents.filter((_, index) =>
      Array.isArray(indices) ? indices.includes(index) : index === indices,
    );
    const peer = trigger.author.kind === "agent";
    const ambient = selected === "none";
    const fallback =
      !peer &&
      selected === "unavailable" &&
      agents.length === 1 &&
      namesAgent(packet.reply, agents[0]!.name);
    if (
      ambient ||
      fallback ||
      (targets.length &&
        (!peer || continuation || targets.every((agent) => agent.ownerUserId === owner)) &&
        targets.every((agent) => agent.proactiveEnabled && agent.homeDeviceId))
    ) {
      const own = targets.filter((agent) => agent.ownerUserId === owner);
      const others = new Set(
        targets.filter((agent) => agent.ownerUserId !== owner).map((agent) => agent.actorId),
      );
      const inputs = messages.flatMap((message, index) => {
        if (ambient) return [{ ...trigger, message }];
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
      const { hints, suppressFollows: addressedAgents } = yield* admitEffect(tx, inputs, finished);
      const observe = peer || ambient;
      if (observe || fallback || others.size) {
        const writer = {
          actorEntityId: trigger.message.authorActorEntityId,
          kind: trigger.author.kind,
        };
        const route = fallback
          ? { kind: "fallback" as const, actor: agents[0]!.actorId }
          : { kind: peer ? ("observe" as const) : ("ambient" as const) };
        hints.push(
          ...(yield* admitConversationMessages(
            tx,
            messages,
            writer,
            addressedAgents,
            others.size
              ? {
                  kind: "direct",
                  actors: others,
                  continuation,
                  peerMentions: peer ? others : undefined,
                }
              : route,
          )),
        );
      }
      for (const hint of hints) effectsFor(tx).hint(hint);
      if (hints.length) return "admitted" as const;
      if (ambient) return "quiet" as const;
    }
  }
  if (before.trigger.author.kind === "agent") return "quiet" as const;
  yield* step(() =>
    tx
      .update(messagingMessages)
      .set({ needsMention: true })
      .where(eq(messagingMessages.id, messageId)),
  );
  effectsFor(tx).hint({
    audience: realtimeKeys.user(before.owner),
    domain: "agent-work",
    workOrganizationId: before.trigger.organizationId,
  });
  return "needs_mention" as const;
});
