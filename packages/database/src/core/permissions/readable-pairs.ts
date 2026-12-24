import { actors } from "../actors/schema";
import { userAgents } from "../actors/user-agents.schema";
import type { DatabaseExecutor } from "../executor";
import { readableCondition } from "./visibility";
import { and, eq, sql } from "drizzle-orm";

export type ReadPair = { actorEntityId: string; entityId: string };

export const pairKey = (pair: ReadPair) => `${pair.actorEntityId}:${pair.entityId}`;

/** Check only the requested actor-record pairs, not their cross product. */
export async function readablePairs(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ReadPair[],
): Promise<Set<string>> {
  if (!pairs.length) return new Set();
  const rows = await readablePairsQuery(db, organizationId, pairs);
  return new Set(rows.map(pairKey));
}

/** Composable form for batching source visibility with other authorization reads. */
export function readablePairsQuery(
  db: DatabaseExecutor,
  organizationId: string,
  pairs: readonly ReadPair[],
) {
  const unique = new Map(pairs.map((pair) => [pairKey(pair), pair]));
  const actorEntityId = sql<string>`p."actorEntityId"`;
  const entityId = sql<string>`p."entityId"`;
  return db
    .select({ actorEntityId, entityId })
    .from(sql`jsonb_to_recordset(${JSON.stringify([...unique.values()])}::jsonb)
      as p("actorEntityId" uuid, "entityId" uuid)`)
    .innerJoin(
      actors,
      and(eq(actors.organizationId, organizationId), eq(actors.entityId, actorEntityId)),
    )
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      readableCondition(
        { organizationId, actorEntityId, disabledApps: userAgents.disabledApps },
        entityId,
      ),
    );
}
