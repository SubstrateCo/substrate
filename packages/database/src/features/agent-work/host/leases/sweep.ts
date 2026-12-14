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
 * When the lease sweep next has work, in one read: the earliest time a live turn's lease counts
 * as expired (at its end after a move, otherwise after the grace period), or the earliest end of
 * the online window of a desktop seen after `devicesSweptAt` minus that window. Null when there
 * is neither.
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
  const [row] = await db.execute<{ at: string | Date | null }>(
    sql`SELECT LEAST((${leaseEnd}), (${offline})) AS at`,
  );
  return row?.at ? new Date(row.at) : null;
}
