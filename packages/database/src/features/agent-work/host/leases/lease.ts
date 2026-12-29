import { userAgents } from "../../../../core/actors/user-agents.schema";
import { user } from "../../../../core/authentication/schema";
import { deviceTouch } from "../../../../core/devices/repository";
import type { DatabaseExecutor } from "../../../../core/executor";
import { AccessDeniedError } from "../../../../errors";
import { hintAgentWork } from "../../hints";
import { inStates } from "../../machine-sql";
import { hintTurnPresence, isPresent } from "../../presence/presence";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { endLostTurnEffect } from "../lifecycle/recovery";
import { leaseGraceMs, leaseUntil } from "./lease-time";
import { and, eq, exists, gt, isNotNull, lte, or, sql } from "drizzle-orm";
import { Effect, DateTime } from "effect";

export async function heartbeatDevice(
  db: DatabaseExecutor,
  userId: string,
  installationId: string,
  now = new Date(),
) {
  const verified = db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.emailVerified, true)));
  const { owned, touched } = deviceTouch(db, userId, installationId, exists(verified));
  const deviceId = sql`(select id from ${owned})`;
  const renewed = db.$with("renewed_leases").as(
    db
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
      )
      .returning({ id: agentTurns.id }),
  );
  // Both writes depend on the verified registration. Return its pre-heartbeat online state.
  const [device] = await db.with(owned, touched, renewed).select().from(owned);
  if (!device) throw new AccessDeniedError();
  return device;
}

function hint(
  db: DatabaseExecutor,
  turns: Iterable<{ ownerUserId: string; organizationId: string }>,
) {
  for (const turn of turns) hintAgentWork(db, turn);
}

export const turnAgent = eq(userAgents.id, agentTurns.userAgentId);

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
