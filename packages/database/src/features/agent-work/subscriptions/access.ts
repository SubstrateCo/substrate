import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { activeScopeActorCondition } from "../../../core/permissions/visibility";
import { RepositoryContext } from "../../../core/repository-context";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations } from "../../messaging/schema";
import { and, eq, inArray } from "drizzle-orm";

export type ReadPair = { actorEntityId: string; entityId: string };

export const pairKey = (pair: ReadPair) => `${pair.actorEntityId}:${pair.entityId}`;

/**
 * The (agent, record) pairs whose agent can read the record now: through its owner's grants,
 * while the agent is enabled and not deleted, and while the record's apps are on. One query per
 * agent.
 */
export async function readablePairs(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ReadPair[],
): Promise<Set<string>> {
  const byAgent = new Map<string, Set<string>>();
  for (const pair of pairs)
    byAgent.set(
      pair.actorEntityId,
      (byAgent.get(pair.actorEntityId) ?? new Set()).add(pair.entityId),
    );
  const readable = new Set<string>();
  for (const [actorEntityId, ids] of byAgent) {
    const agent = RepositoryContext.forRead(db, { organizationId, actorEntityId });
    const rows = await db
      .select({ entityId: entities.entityId })
      .from(entities)
      .where(
        and(
          eq(entities.organizationId, organizationId),
          inArray(entities.entityId, [...ids]),
          agent.readable(entities.entityId),
        ),
      );
    for (const row of rows) readable.add(pairKey({ actorEntityId, entityId: row.entityId }));
  }
  return readable;
}

export type ConversationPair = {
  actorEntityId: string;
  ownerUserId: string;
  conversationId: string;
};

export const conversationPairKey = (pair: Omit<ConversationPair, "ownerUserId">) =>
  `${pair.actorEntityId}:${pair.conversationId}`;

/**
 * The (agent, conversation) pairs whose agent's owner sees the conversation now, while the agent
 * is enabled and not deleted, as `readablePairs` requires for records. One query per agent.
 */
export async function visibleConversationPairs(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ConversationPair[],
): Promise<Set<string>> {
  const byAgent = new Map<string, { ownerUserId: string; ids: Set<string> }>();
  for (const pair of pairs) {
    const entry = byAgent.get(pair.actorEntityId) ?? {
      ownerUserId: pair.ownerUserId,
      ids: new Set<string>(),
    };
    entry.ids.add(pair.conversationId);
    byAgent.set(pair.actorEntityId, entry);
  }
  const visible = new Set<string>();
  for (const [actorEntityId, { ownerUserId, ids }] of byAgent) {
    const rows = await db
      .select({ id: messagingConversations.id })
      .from(messagingConversations)
      .where(
        and(
          inArray(messagingConversations.id, [...ids]),
          visibleConversations(db, { userId: ownerUserId, organizationId }),
          activeScopeActorCondition({ organizationId, actorEntityId }),
        ),
      );
    for (const row of rows)
      visible.add(conversationPairKey({ actorEntityId, conversationId: row.id }));
  }
  return visible;
}
