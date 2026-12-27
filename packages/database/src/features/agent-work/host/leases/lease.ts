import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { hintAgentWork } from "../../hints";
import { inStates } from "../../machine-sql";
import { hintTurnPresence, isPresent } from "../../presence/presence";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { endLostTurnEffect } from "../lifecycle/recovery";
import { leaseGraceMs, leaseUntil } from "./lease-time";
import { and, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { Effect, DateTime } from "effect";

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
        inStates(agentTurns.status, liveStatuses),
        gt(agentTurns.leaseExpiresAt, new Date(now.getTime() - leaseGraceMs)),
      ),
    );
}

function hint(
  db: DatabaseExecutor,
  turns: Iterable<{ ownerUserId: string; organizationId: string }>,
) {
  for (const turn of turns) hintAgentWork(db, turn);
}

export const turnAgent = eq(userAgents.id, agentTurns.userAgentId);

/** Revocation ends live work immediately through the existing lost-host transition. */
export async function endDeviceLeases(
  db: DatabaseExecutor,
  deviceId: string,
  now = new Date(),
  organizationIds?: string[],
) {
  return runWorkflow(
    Effect.gen(function* () {
      const turns = yield* step(() =>
        db
          .select()
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.leaseDeviceId, deviceId),
              inStates(agentTurns.status, liveStatuses),
              organizationIds ? inArray(agentTurns.organizationId, organizationIds) : undefined,
            ),
          ),
      );
      for (const turn of turns) yield* endLostTurnEffect(db, turn, "app", now);
      yield* step(() =>
        hintTurnPresence(
          db,
          turns.filter((turn) => isPresent(turn.status)),
        ),
      );
      hint(db, turns);
    }),
  );
}

/** A live turn whose lease has ended: at once after a move, or after the grace period. */
export function expiredLease(now: Date) {
  const graceEnd = new Date(now.getTime() - leaseGraceMs);
  return and(
    inStates(agentTurns.status, liveStatuses),
    isNotNull(agentTurns.leaseExpiresAt),
    lte(agentTurns.leaseExpiresAt, now),
    or(
      sql`${userAgents.homeDeviceId} IS DISTINCT FROM ${agentTurns.leaseDeviceId}`,
      lte(agentTurns.leaseExpiresAt, graceEnd),
    ),
  );
}

export const sweepExpiredLeasesEffect = Effect.fn("AgentWork.sweepExpiredLeases")(function* (
  db: DatabaseExecutor,
  at?: Date,
  scope: { ownerUserId?: string; limit?: number } = {},
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const rows = yield* step(() =>
    db
      .select({ turn: agentTurns, homeDeviceId: userAgents.homeDeviceId })
      .from(agentTurns)
      .innerJoin(userAgents, turnAgent)
      .where(
        and(
          expiredLease(now),
          scope.ownerUserId ? eq(agentTurns.ownerUserId, scope.ownerUserId) : undefined,
        ),
      )
      .limit(scope.limit ?? 100),
  );
  for (const { turn, homeDeviceId } of rows)
    yield* endLostTurnEffect(db, turn, homeDeviceId === turn.leaseDeviceId ? "app" : "moved", now);
  yield* step(() =>
    hintTurnPresence(
      db,
      rows.flatMap(({ turn }) => (isPresent(turn.status) ? [turn] : [])),
    ),
  );
  hint(
    db,
    rows.map(({ turn }) => turn),
  );
  return rows.length;
});

export function sweepExpiredLeases(...args: Parameters<typeof sweepExpiredLeasesEffect>) {
  return runWorkflow(sweepExpiredLeasesEffect(...args));
}

export const endMovedLeasesEffect = Effect.fn("AgentWork.endMovedLeases")(function* (
  db: DatabaseExecutor,
  userAgentId: string,
  homeDeviceId: string,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const turns = yield* step(() =>
    db
      .select()
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.userAgentId, userAgentId),
          inStates(agentTurns.status, liveStatuses),
          sql`${agentTurns.leaseDeviceId} IS DISTINCT FROM ${homeDeviceId}`,
        ),
      ),
  );
  for (const turn of turns) yield* endLostTurnEffect(db, turn, "moved", now);
  yield* step(() =>
    hintTurnPresence(
      db,
      turns.filter((turn) => isPresent(turn.status)),
    ),
  );
  if (turns.length) hint(db, [turns[0]!]);
  return turns.length;
});
