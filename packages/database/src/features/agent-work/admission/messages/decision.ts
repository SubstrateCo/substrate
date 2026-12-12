import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../../core/executor";
import { messagingConversations, messagingMessages } from "../../../messaging/schema";
import { admit, lockedWorkspaces, type MessageTrigger } from "../admission";
import { threadAddress } from "./addressing";
import { and, desc, eq, isNull, lte, or } from "drizzle-orm";

export type AddressPacket = {
  agents: string[];
  context: { speaker: number | "owner"; text: string }[];
  reply: string;
};

async function evidence(db: DatabaseExecutor, id: string, now: Date) {
  const [row] = await db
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
    );
  if (
    !row?.userId ||
    !row.message.threadId ||
    now.getTime() - row.message.createdAt.getTime() > 300_000
  )
    return;
  const { message } = row;
  const trigger: MessageTrigger = {
    type: "message",
    message,
    author: { kind: "human", userId: row.userId },
    organizationId: message.authorOrganizationId,
    conversationKind: row.kind,
  };
  if (await lockedWorkspaces(db, now)(trigger.organizationId)) return;
  const address = await threadAddress(db, trigger);
  if (address?.kind !== "decide") return;
  const history = await db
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
        or(
          eq(messagingMessages.threadId, row.message.threadId),
          eq(messagingMessages.id, row.message.threadId),
        ),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
    .limit(9);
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
    reply: message.body.slice(0, 1024),
  };
  return { trigger, packet, agents: address.agents, owner: row.userId };
}

/** Only the source message is pending. No executable work exists until revalidation. */
export async function claimThreadReply(db: Database, now = new Date()) {
  const [next] = await db
    .select({ id: messagingMessages.id, due: messagingMessages.attentionDueAt })
    .from(messagingMessages)
    .where(lte(messagingMessages.attentionDueAt, now))
    .orderBy(messagingMessages.attentionDueAt)
    .limit(1);
  if (!next?.due) return;
  const lease = new Date(now.getTime() + 30_000);
  const [claimed] = await db
    .update(messagingMessages)
    .set({ attentionDueAt: lease })
    .where(and(eq(messagingMessages.id, next.id), eq(messagingMessages.attentionDueAt, next.due)))
    .returning({ id: messagingMessages.id });
  if (!claimed) return;
  const before = await evidence(db, next.id, now);
  const complete = (selected: number | "none" | null, finished = new Date()) =>
    commit(db, async (tx) => {
      if (finished >= lease) return;
      const [owned] = await tx
        .update(messagingMessages)
        .set({ attentionDueAt: null })
        .where(and(eq(messagingMessages.id, next.id), eq(messagingMessages.attentionDueAt, lease)))
        .returning({ id: messagingMessages.id });
      if (!owned || !before) return;
      if (selected === "none") return;
      const current = await evidence(tx, next.id, finished);
      const target =
        current &&
        selected !== null &&
        Number.isInteger(selected) &&
        JSON.stringify(current.packet) === JSON.stringify(before.packet) &&
        JSON.stringify(current.agents) === JSON.stringify(before.agents) &&
        current.agents[selected];
      if (!current || !target) {
        await tx
          .update(messagingMessages)
          .set({ needsMention: true })
          .where(eq(messagingMessages.id, next.id));
        effectsFor(tx).hint({
          audience: realtimeKeys.user(before.owner),
          domain: "agent-work",
          workOrganizationId: before.trigger.organizationId,
        });
        return;
      }
      const { hints } = await admit(
        tx,
        [{ ...current.trigger, implicitActorId: target.actorId }],
        finished,
      );
      for (const hint of hints) effectsFor(tx).hint(hint);
    });
  return { packet: before?.packet, complete };
}
