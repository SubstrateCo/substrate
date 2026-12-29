import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { deviceOnlineMs, devicesWentOffline } from "../../../../core/devices/repository";
import { desktopDevices } from "../../../../core/devices/schema";
import { commit, type Committed } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow, type WorkFailure } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { expiredLease, sweepExpiredLeases, turnAgent } from "./lease";
import { leaseGraceMs } from "./lease-time";
import { and, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { Effect, DateTime } from "effect";

/**
 * Ends the live turns of hosts that went away, for every owner. Trusted: the server's periodic
 * worker runs it. Returns how many turns ended, and the hints to publish after commit.
 */
const sweepAgentLeasesEffect = Effect.fn("AgentWork.sweepAgentLeases")(function* (
  db: DatabaseExecutor,
  at?: Date,
): Effect.fn.Return<Committed<number>, WorkFailure> {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const [any] = yield* step(() =>
    db
      .select({ id: agentTurns.id })
      .from(agentTurns)
      .innerJoin(userAgents, turnAgent)
      .where(expiredLease(now))
      .limit(1),
  );
  if (!any) return { result: 0, hints: [] };
  return yield* step(() => commit(db, (tx) => sweepExpiredLeases(tx, now)));
});

export function sweepAgentLeases(...args: Parameters<typeof sweepAgentLeasesEffect>) {
  return runWorkflow(sweepAgentLeasesEffect(...args));
}

/**
 * Hints the owners whose desktops went offline in `(from, to]`: their agents' status changed by
 * time alone. Trusted: the server's periodic worker runs it after each lease sweep. A desktop that
 * comes online hints through its heartbeat or registration.
 */
export async function sweepOfflineDevices(
  db: DatabaseExecutor,
  from: Date,
  to: Date,
): Promise<Committed<number>> {
  const owners = await devicesWentOffline(db, from, to);
  return {
    result: owners.length,
    hints: owners.map((userId) => ({
      audience: realtimeKeys.user(userId),
      domain: "agent-work",
      scope: "devices",
    })),
  };
}

/**
 * Read both deadlines together so a desktop going offline need not probe expired turns.
 * A moved turn expires at its lease end; other turns get the grace period.
 */
export async function nextAgentSweepAt(db: DatabaseExecutor, devicesSweptAt: Date) {
  const leaseEnd = db
    .select({
      at: sql`min(CASE WHEN ${userAgents.homeDeviceId} IS DISTINCT FROM ${agentTurns.leaseDeviceId}
        THEN ${agentTurns.leaseExpiresAt}
        ELSE ${agentTurns.leaseExpiresAt} + ${`${leaseGraceMs} milliseconds`}::interval END)`,
    })
    .from(agentTurns)
    .innerJoin(userAgents, turnAgent)
    .where(and(inArray(agentTurns.status, liveStatuses), isNotNull(agentTurns.leaseExpiresAt)));
  const offline = db
    .select({
      at: sql`min(${desktopDevices.lastSeenAt}) + ${`${deviceOnlineMs} milliseconds`}::interval`,
    })
    .from(desktopDevices)
    .where(gt(desktopDevices.lastSeenAt, new Date(devicesSweptAt.getTime() - deviceOnlineMs)));
  type Timestamp = string | Date | null;
  const [row] = await db.execute<{ lease: Timestamp; offline: Timestamp }>(
    sql`SELECT (${leaseEnd}) AS lease, (${offline}) AS offline`,
  );
  const lease = row?.lease ? new Date(row.lease) : null;
  const devices = row?.offline ? new Date(row.offline) : null;
  const next = lease && devices ? (lease < devices ? lease : devices) : lease ?? devices;
  return { lease, devices, next };
}
