import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../../core/executor";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { runWorkflow, step } from "../../workflow";
import { admitEffect, lockedWorkspaces, type MessageTrigger } from "../admission";
import { addressedText, threadAddressEffect } from "./addressing";
import { and, desc, eq, isNull, lte, or } from "drizzle-orm";
import { Effect } from "effect";

export type AddressPacket = {
  agents: string[];
  context: { speaker: number | "owner"; text: string }[];
  reply: string;
};

const evidence = Effect.fn("evidence")(function* (db: DatabaseExecutor, id: string, now: Date) {
  const [row] = yield* step(() =>
    db
      .select({
        message: messagingMessages,
        kind: messagingConversations.kind,
        userId: actors.userId,
      })
      .from(messagingMessages)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingMessages.conversationId),
      )
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .where(
        and(
          eq(messagingMessages.id, id),
          isNull(messagingMessages.deletedAt),
          isNull(messagingMessages.editedAt),
        ),
      ),
  );
  if (!row?.userId || !row.message.threadId) return;
  const { message } = row;
  const trigger: MessageTrigger = {
    type: "message",
    message,
    author: { kind: "human", userId: row.userId },
    organizationId: message.authorOrganizationId,
    conversationKind: row.kind,
  };
  const unresolved = { trigger, owner: row.userId, packet: undefined, agents: undefined };
  if (
    now.getTime() - message.createdAt.getTime() > 300_000 ||
    (yield* step(() => lockedWorkspaces(db, now)(trigger.organizationId)))
  )
    return unresolved;
  const address = yield* threadAddressEffect(db, trigger);
  if (address?.kind !== "decide") return unresolved;
  const threadId = row.message.threadId;
  const history = yield* step(() =>
    db
      .select({
        actor: messagingMessages.authorActorEntityId,
        text: messagingMessages.body,
        id: messagingMessages.id,
      })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.conversationId, message.conversationId),
          isNull(messagingMessages.deletedAt),
          or(eq(messagingMessages.threadId, threadId), eq(messagingMessages.id, threadId)),
        ),
      )
      .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
      .limit(9),
  );
  // Never let a late decision answer over a newer reply.
  if (history[0]?.id !== message.id) return;
  const packet: AddressPacket = {
    agents: address.agents.map((agent) => agent.name),
    context: history
      .slice(1)
      .reverse()
      .map((item) => ({
        speaker:
          item.actor === message.authorActorEntityId
            ? "owner"
            : address.agents.findIndex((agent) => agent.actorId === item.actor),
        text: item.text.slice(0, 512),
      })),
    reply: addressedText(message.body).slice(0, 1024),
  };
  if (!packet.reply || packet.context.some((item) => item.speaker === -1)) return unresolved;
  return { trigger, packet, agents: address.agents, owner: row.userId };
});

/** Only the source message is pending. No executable work exists until revalidation. */
export async function claimThreadReply(db: Database, now = new Date()) {
  const claim = await runWorkflow(claimReply(db, now));
  if (!claim) return;
  const { messageId, lease, before, analytics } = claim;
  const complete = (
    selected: number | "none" | null,
    finished = new Date(),
    overhead?: { tokens: number; elapsedMs: number },
  ) =>
    commit(db, (tx) =>
      runWorkflow(completeReply(tx, messageId, lease, before, selected, finished, overhead)),
    );
  return { packet: before?.packet, complete, analytics, messageId };
}

const claimReply = Effect.fn("claimReply")(function* (db: Database, now: Date) {
  const [next] = yield* step(() =>
    db
      .select({
        id: messagingMessages.id,
        due: messagingMessages.attentionDueAt,
        organizationId: messagingMessages.authorOrganizationId,
        userId: actors.userId,
      })
      .from(messagingMessages)
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .where(lte(messagingMessages.attentionDueAt, now))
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
  selected: number | "none" | null,
  finished: Date,
  overhead?: { tokens: number; elapsedMs: number },
) {
  if (finished >= lease) return "stale" as const;
  const [owned] = yield* step(() =>
    tx
      .update(messagingMessages)
      .set({ attentionDueAt: null })
      .where(and(eq(messagingMessages.id, messageId), eq(messagingMessages.attentionDueAt, lease)))
      .returning({ id: messagingMessages.id }),
  );
  if (!owned || !before) return "stale" as const;
  const current = before.packet && (yield* evidence(tx, messageId, finished));
  const sameThread =
    current?.trigger.message.conversationId === before.trigger.message.conversationId &&
    current.trigger.message.threadId === before.trigger.message.threadId;
  if (
    current?.packet &&
    sameThread &&
    JSON.stringify([current.packet, current.agents]) ===
      JSON.stringify([before.packet, before.agents])
  ) {
    if (selected === "none") return "quiet" as const;
    const target = selected !== null && Number.isInteger(selected) && current.agents[selected];
    if (target && target.proactiveEnabled) {
      const { hints, items } = yield* admitEffect(
        tx,
        [{ ...current.trigger, implicitActorId: target.actorId, inferred: true, overhead }],
        finished,
      );
      for (const hint of hints) effectsFor(tx).hint(hint);
      if (items.length) return "admitted" as const;
    }
  }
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
