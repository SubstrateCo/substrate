import { userAgents } from "../../../../core/actors/user-agents.schema";
import { user } from "../../../../core/authentication/schema";
import { deviceTouch } from "../../../../core/devices/repository";
import { desktopDevices } from "../../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { deviceGrant } from "../../../../core/session/device";
import { AccessDeniedError } from "../../../../errors";
import { hintAgentWork } from "../../hints";
import { inStates } from "../../machine-sql";
import { hintTurnPresence, isPresent } from "../../presence/presence";
import { agentSessions } from "../../queue/sessions.schema";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step, workflow } from "../../workflow";
import { liveStatuses, type TurnRow } from "../held-turn";
import { endLostTurnEffect } from "../lifecycle/recovery";
import { leaseGraceMs, leaseUntil } from "./lease-time";
import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { Effect, DateTime } from "effect";

export async function heartbeatDevice(
  db: DatabaseExecutor,
  userId: string,
  installationId: string,
  now = new Date(),
  runtimeEpoch?: number,
) {
  const verified = db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.emailVerified, true)));
  const fence =
    runtimeEpoch === undefined
      ? undefined
      : exists(
          db
            .select({ id: agentTurns.id })
            .from(agentTurns)
            .innerJoin(userAgents, turnAgent)
            .where(renewableLease(db, sql`${desktopDevices.id}`, now)),
        );
  const { owned, touched } = deviceTouch(
    db,
    userId,
    installationId,
    exists(verified),
    runtimeEpoch,
    fence,
  );
  const deviceId =
    runtimeEpoch === undefined
      ? sql`coalesce((select id from ${touched}), (select id from ${owned}))`
      : sql`(select id from ${touched})`;
  const renewed = db
    .$with("renewed_leases")
    .as(leaseRenewal(db, deviceId, now).returning({ id: agentTurns.id }));
  // Both writes depend on the verified registration. Return its pre-heartbeat online state.
  const [row] = await db
    .with(owned, touched, renewed)
    .select()
    .from(owned)
    .where(or(sql`not ${owned.needsFence}`, eq(owned.id, deviceId)));
  if (!row) throw new AccessDeniedError();
  const { needsFence: _, ...device } = row;
  return device;
}

function hint(
  db: DatabaseExecutor,
  turns: Iterable<{ ownerUserId: string; organizationId: string }>,
) {
  for (const turn of turns) hintAgentWork(db, turn);
}

export const turnAgent = eq(userAgents.id, agentTurns.userAgentId);

function renewableLease(db: DatabaseExecutor, deviceId: string | SQL, now: Date) {
  const authorized = db
    .select({ id: desktopDevices.id })
    .from(desktopDevices)
    .where(
      and(
        eq(desktopDevices.id, agentTurns.leaseDeviceId),
        eq(desktopDevices.userId, agentTurns.ownerUserId),
        isNull(desktopDevices.revokedAt),
        or(isNull(desktopDevices.publicKeyThumbprint), deviceGrant(db, agentTurns.organizationId)),
      ),
    );
  return and(
    turnAgent,
    eq(userAgents.homeDeviceId, deviceId),
    eq(agentTurns.leaseDeviceId, deviceId),
    exists(authorized),
    inStates(agentTurns.status, liveStatuses),
    gt(agentTurns.leaseExpiresAt, new Date(now.getTime() - leaseGraceMs)),
  );
}

function leaseRenewal(db: DatabaseExecutor, deviceId: string | SQL, now: Date) {
  return db
    .update(agentTurns)
    .set({ leaseExpiresAt: leaseUntil(now) })
    .from(userAgents)
    .where(renewableLease(db, deviceId, now));
}

export async function renewLeases(db: DatabaseExecutor, deviceId: string, now = new Date()) {
  await leaseRenewal(db, deviceId, now);
}

/** Revocation ends live work immediately through the existing lost-host transition. */
export async function endDeviceLeases(
  db: DatabaseExecutor,
  deviceId: string,
  now = new Date(),
  organizationIds?: string[],
) {
  return runWorkflow(
    Effect.gen(function* () {
      const rows = yield* step(() =>
        db
          .select({ turn: agentTurns, session: agentSessions })
          .from(agentTurns)
          .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
          .where(
            and(
              eq(agentTurns.leaseDeviceId, deviceId),
              inStates(agentTurns.status, liveStatuses),
              organizationIds ? inArray(agentTurns.organizationId, organizationIds) : undefined,
            ),
          ),
      );
      const turns: TurnRow[] = [];
      for (const { turn, session } of rows)
        if (yield* endLostTurnEffect(db, turn, session, "app", now)) turns.push(turn);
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
      .select({ turn: agentTurns, session: agentSessions, homeDeviceId: userAgents.homeDeviceId })
      .from(agentTurns)
      .innerJoin(userAgents, turnAgent)
      .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .where(
        and(
          expiredLease(now),
          scope.ownerUserId ? eq(agentTurns.ownerUserId, scope.ownerUserId) : undefined,
        ),
      )
      .limit(scope.limit ?? 100),
  );
  const ended: TurnRow[] = [];
  for (const { turn, session, homeDeviceId } of rows) {
    const reason = homeDeviceId === turn.leaseDeviceId ? "app" : "moved";
    if (yield* endLostTurnEffect(db, turn, session, reason, now)) ended.push(turn);
  }
  yield* step(() =>
    hintTurnPresence(
      db,
      ended.filter((turn) => isPresent(turn.status)),
    ),
  );
  hint(db, ended);
  return ended.length;
});

export const sweepExpiredLeases = workflow(sweepExpiredLeasesEffect);

export const endMovedLeasesEffect = Effect.fn("AgentWork.endMovedLeases")(function* (
  db: DatabaseExecutor,
  userAgentId: string,
  homeDeviceId: string,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const rows = yield* step(() =>
    db
      .select({ turn: agentTurns, session: agentSessions })
      .from(agentTurns)
      .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .where(
        and(
          eq(agentTurns.userAgentId, userAgentId),
          inStates(agentTurns.status, liveStatuses),
          sql`${agentTurns.leaseDeviceId} IS DISTINCT FROM ${homeDeviceId}`,
        ),
      ),
  );
  const turns: TurnRow[] = [];
  for (const { turn, session } of rows)
    if (yield* endLostTurnEffect(db, turn, session, "moved", now)) turns.push(turn);
  yield* step(() =>
    hintTurnPresence(
      db,
      turns.filter((turn) => isPresent(turn.status)),
    ),
  );
  if (turns.length) hint(db, [turns[0]!]);
  return turns.length;
});
