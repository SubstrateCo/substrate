import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { hintTurnPresence, isPresent } from "../../presence/presence";
import { agentTurns } from "../../turns/turns.schema";
import { liveStatuses } from "../held-turn";
import { endLostTurn } from "../lifecycle/recovery";
import { leaseGraceMs, leaseUntil } from "./lease-time";
import { and, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm";

export async function renewLeases(db: DatabaseExecutor, deviceId: string, now = new Date()) {
  await db
    .update(agentTurns)
    .set({ leaseExpiresAt: leaseUntil(now) })
    .from(userAgents)
    .where(
      and(
        turnAgent,
        eq(userAgents.homeDeviceId, deviceId),
        eq(agentTurns.leaseDeviceId, deviceId),
        inArray(agentTurns.status, liveStatuses),
        gt(agentTurns.leaseExpiresAt, new Date(now.getTime() - leaseGraceMs)),
      ),
    );
}

function hint(
  db: DatabaseExecutor,
  turns: Iterable<{ ownerUserId: string; organizationId: string }>,
) {
  for (const turn of turns)
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      workOrganizationId: turn.organizationId,
    });
}

export const turnAgent = eq(userAgents.id, agentTurns.userAgentId);

/** A live turn whose lease has ended: at once after a move, or after the grace period. */
export function expiredLease(now: Date) {
  const graceEnd = new Date(now.getTime() - leaseGraceMs);
  return and(
    inArray(agentTurns.status, liveStatuses),
    isNotNull(agentTurns.leaseExpiresAt),
    lte(agentTurns.leaseExpiresAt, now),
    or(
      sql`${userAgents.homeDeviceId} IS DISTINCT FROM ${agentTurns.leaseDeviceId}`,
      lte(agentTurns.leaseExpiresAt, graceEnd),
    ),
  );
}

export async function sweepExpiredLeases(
  db: DatabaseExecutor,
  now = new Date(),
  scope: { ownerUserId?: string; limit?: number } = {},
) {
  const rows = await db
    .select({ turn: agentTurns, homeDeviceId: userAgents.homeDeviceId })
    .from(agentTurns)
    .innerJoin(userAgents, turnAgent)
    .where(
      and(
        expiredLease(now),
        scope.ownerUserId ? eq(agentTurns.ownerUserId, scope.ownerUserId) : undefined,
      ),
    )
    .limit(scope.limit ?? 100);
  for (const { turn, homeDeviceId } of rows)
    await endLostTurn(db, turn, homeDeviceId === turn.leaseDeviceId ? "app" : "moved", now);
  await hintTurnPresence(
    db,
    rows.flatMap(({ turn }) => (isPresent(turn.status) ? [turn] : [])),
  );
  hint(
    db,
    rows.map(({ turn }) => turn),
  );
  return rows.length;
}

export async function endMovedLeases(
  db: DatabaseExecutor,
  userAgentId: string,
  homeDeviceId: string,
  now = new Date(),
) {
  const turns = await db
    .select()
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.userAgentId, userAgentId),
        inArray(agentTurns.status, liveStatuses),
        sql`${agentTurns.leaseDeviceId} IS DISTINCT FROM ${homeDeviceId}`,
      ),
    );
  for (const turn of turns) await endLostTurn(db, turn, "moved", now);
  await hintTurnPresence(
    db,
    turns.filter((turn) => isPresent(turn.status)),
  );
  if (turns.length) hint(db, [turns[0]!]);
  return turns.length;
}
