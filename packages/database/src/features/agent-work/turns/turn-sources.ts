import type { TurnSourceMessage } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { messagingMessages } from "../../messaging/schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRequests } from "../requests/requests.schema";
import { agentTurnSourceMessages, agentTurns } from "./turns.schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

type Turn = Pick<typeof agentTurns.$inferSelect, "id" | "organizationId">;

/**
 * Records the messages a turn answers, as its host reports them. The first report wins. Only
 * messages that exist in the named conversation are kept; their thread and time come from the
 * message. Returns whether this report recorded any.
 */
export async function recordTurnSources(
  db: DatabaseExecutor,
  turn: Turn,
  sources: readonly Pick<TurnSourceMessage, "messageId" | "conversationId">[],
) {
  if (!sources.length) return false;
  const [recorded] = await db
    .select({ turnId: agentTurnSourceMessages.turnId })
    .from(agentTurnSourceMessages)
    .where(eq(agentTurnSourceMessages.turnId, turn.id))
    .limit(1);
  if (recorded) return false;
  const messages = await db
    .select({ id: messagingMessages.id, conversationId: messagingMessages.conversationId })
    .from(messagingMessages)
    .where(
      inArray(
        messagingMessages.id,
        sources.map((source) => source.messageId),
      ),
    );
  const named = messages.filter((message) =>
    sources.some(
      (source) =>
        source.messageId === message.id && source.conversationId === message.conversationId,
    ),
  );
  if (!named.length) return false;
  const inserted = await db
    .insert(agentTurnSourceMessages)
    .values(
      named.map((message) => ({
        organizationId: turn.organizationId,
        turnId: turn.id,
        conversationId: message.conversationId,
        messageId: message.id,
      })),
    )
    .onConflictDoNothing()
    .returning({ turnId: agentTurnSourceMessages.turnId });
  return inserted.length > 0;
}

/** The source messages of each turn, oldest first. */
export async function turnSourceMessages(db: DatabaseExecutor, turnIds: readonly string[]) {
  const sources = new Map<string, TurnSourceMessage[]>();
  if (!turnIds.length) return sources;
  const rows = await db
    .select({
      turnId: agentTurnSourceMessages.turnId,
      messageId: messagingMessages.id,
      conversationId: messagingMessages.conversationId,
      threadId: messagingMessages.threadId,
      createdAt: messagingMessages.createdAt,
    })
    .from(agentTurnSourceMessages)
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.conversationId, agentTurnSourceMessages.conversationId),
        eq(messagingMessages.id, agentTurnSourceMessages.messageId),
      ),
    )
    .where(inArray(agentTurnSourceMessages.turnId, [...turnIds]))
    .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id));
  for (const { turnId, createdAt, ...message } of rows) {
    const list = sources.get(turnId) ?? [];
    list.push({ ...message, createdAt: createdAt.toISOString() });
    sources.set(turnId, list);
  }
  return sources;
}

export interface RequestAnchor {
  requestId: string;
  anchorMessageId: string | null;
}

/**
 * The requests each turn answers, from its answer and approval items, with the message each
 * request is anchored to.
 */
export async function turnRequestAnchors(db: DatabaseExecutor, turnIds: readonly string[]) {
  const anchors = new Map<string, RequestAnchor[]>();
  if (!turnIds.length) return anchors;
  const rows = await db
    .select({
      turnId: agentWorkItems.turnId,
      requestId: agentRequests.id,
      anchorMessageId: agentRequests.anchorMessageId,
    })
    .from(agentWorkItems)
    .innerJoin(
      agentRequests,
      eq(agentRequests.id, sql`(${agentWorkItems.sourceRef}->>'requestId')::uuid`),
    )
    .where(
      and(
        inArray(agentWorkItems.turnId, [...turnIds]),
        inArray(agentWorkItems.source, ["answer", "approval_result"]),
      ),
    )
    .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id));
  for (const { turnId, ...anchor } of rows) {
    if (!turnId) continue;
    const list = anchors.get(turnId) ?? [];
    list.push(anchor);
    anchors.set(turnId, list);
  }
  return anchors;
}
