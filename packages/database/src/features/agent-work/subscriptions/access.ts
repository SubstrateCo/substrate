import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { RepositoryContext } from "../../../core/repository-context";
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
    const agent = new RepositoryContext(db, { organizationId, actorEntityId });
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
