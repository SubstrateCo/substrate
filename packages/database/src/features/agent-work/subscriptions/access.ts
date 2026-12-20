import type { DatabaseExecutor } from "../../../core/executor";
import { activeScopeActorCondition } from "../../../core/permissions/visibility";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations } from "../../messaging/schema";
import { and, eq, sql } from "drizzle-orm";

export type ConversationPair = {
  actorEntityId: string;
  ownerUserId: string;
  conversationId: string;
};

export const conversationPairKey = (pair: Omit<ConversationPair, "ownerUserId">) =>
  `${pair.actorEntityId}:${pair.conversationId}`;

/**
 * The (agent, conversation) pairs whose agent's owner sees the conversation now, while the agent
 * is enabled and not deleted, as `readablePairs` requires for records.
 */
export async function visibleConversationPairs(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ConversationPair[],
): Promise<Set<string>> {
  if (!pairs.length) return new Set();
  const rows = await visibleConversationPairsQuery(db, organizationId, pairs);
  return new Set(rows.map(conversationPairKey));
}

/** Composable form for batching source visibility with binding authority. */
export function visibleConversationPairsQuery(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ConversationPair[],
) {
  const unique = new Map(pairs.map((pair) => [conversationPairKey(pair), pair]));
  const actorEntityId = sql<string>`p."actorEntityId"`;
  return db
    .select({ actorEntityId, conversationId: messagingConversations.id })
    .from(messagingConversations)
    .innerJoin(
      sql`jsonb_to_recordset(${JSON.stringify([...unique.values()])}::jsonb)
        as p("actorEntityId" uuid, "ownerUserId" text, "conversationId" uuid)`,
      eq(messagingConversations.id, sql`p."conversationId"`),
    )
    .where(
      and(
        visibleConversations(db, { userId: sql`p."ownerUserId"`, organizationId }),
        activeScopeActorCondition({ organizationId, actorEntityId }),
      ),
    );
}
