import type {
  HostReconcileInput,
  HostReconcileResult,
} from "@substrate/contracts/agent-work/control";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { claimableStatuses } from "../../queue/items";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { liveStatuses } from "../held-turn";
import { expiredLease, turnAgent } from "../leases/lease";
import { steerTurnsWithChanges } from "../steering/steer";
import { hostTurnsWhere } from "../views";
import { claimableItem, claimTurnIds, homelessWithWork } from "./claim";
import { and, eq, exists, gt, inArray, isNull, min, or, sql } from "drizzle-orm";

function leasedToDevice(identity: ResolvedDeviceIdentity) {
  return and(
    eq(agentTurns.leaseDeviceId, identity.deviceId),
    eq(agentTurns.ownerUserId, identity.userId),
    eq(agentTurns.organizationId, identity.organizationId),
    inArray(agentTurns.status, liveStatuses),
  );
}

export function syncTurns(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  return hostTurnsWhere(db, leasedToDevice(identity));
}

/**
 * The first future time, in whole milliseconds rounded up, at which a queued item of an agent the
 * device runs or would adopt becomes available. A timer set for it never fires before the item is.
 */
function nextAvailableMs(db: DatabaseExecutor, identity: ResolvedDeviceIdentity, now: Date) {
  const agents = db
    .select({ id: userAgents.id })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        isNull(userAgents.deletedAt),
        or(
          and(eq(userAgents.homeDeviceId, identity.deviceId), eq(userAgents.enabled, true)),
          isNull(userAgents.homeDeviceId),
        ),
      ),
    );
  const next = db
    .select({ at: min(agentWorkItems.availableAt) })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.organizationId, identity.organizationId),
        eq(agentWorkItems.ownerUserId, identity.userId),
        inArray(agentWorkItems.userAgentId, agents),
        inArray(agentWorkItems.status, claimableStatuses),
        gt(agentWorkItems.availableAt, now),
      ),
    );
  return sql`CEIL(EXTRACT(EPOCH FROM (${next})) * 1000)::float8`;
}

const isoOrNull = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? null : new Date(ms).toISOString();

async function nextAvailableAt(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now = new Date(),
) {
  const [row] = await db.execute<{ next: number | null }>(
    sql`SELECT ${nextAvailableMs(db, identity, now)} AS "next"`,
  );
  return isoOrNull(row?.next);
}

/**
 * Whether a reconciliation that reports no turns has anything to do: work to claim or adopt, an
 * expired lease of the owner to sweep, or a live turn leased to the device. Also when the next
 * queued item becomes available. One read-only statement.
 */
export async function probeHost(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now = new Date(),
) {
  const claimable = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(claimableItem(db, identity, now));
  const homeless = db
    .select({ id: userAgents.id })
    .from(userAgents)
    .where(homelessWithWork(db, identity, now));
  const expired = db
    .select({ id: agentTurns.id })
    .from(agentTurns)
    .innerJoin(userAgents, turnAgent)
    .where(and(expiredLease(now), eq(agentTurns.ownerUserId, identity.userId)));
  const leased = db.select({ id: agentTurns.id }).from(agentTurns).where(leasedToDevice(identity));
  const [row] = await db.execute<{ work: boolean; next: number | null }>(
    sql`SELECT (${exists(claimable)} OR ${exists(homeless)} OR ${exists(expired)} OR ${exists(leased)}) AS "work", ${nextAvailableMs(db, identity, now)} AS "next"`,
  );
  return { work: Boolean(row?.work), nextAvailableAt: isoOrNull(row?.next) };
}

/** One transaction chooses new work and input for the device's current attempts. */
export async function reconcileHost(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: Omit<HostReconcileInput, "organizationId" | "installationId">,
  now = new Date(),
): Promise<HostReconcileResult> {
  const known = await claimTurnIds(db, identity, { busySessionIds: input.busySessionIds }, now);
  const live = await syncTurns(db, identity);
  const reported = new Map(input.turns.map((turn) => [turn.turnId, turn]));
  const steered = live.flatMap(({ turn }) => {
    const facts = reported.get(turn.id);
    if (!facts || facts.attempt !== turn.attempt || turn.status === "stopping") return [];
    return [{ turnId: turn.id, input: facts }];
  });
  const inputs: HostReconcileResult["inputs"] = [];
  let changed = false;
  const results = steered.length
    ? await steerTurnsWithChanges(db, identity, steered, now, known)
    : [];
  for (const [index, { changed: turnChanged, ...result }] of results.entries()) {
    const { turnId, input: facts } = steered[index]!;
    changed ||= turnChanged;
    if (result.items.length || result.waiting)
      inputs.push({ turnId, attempt: facts.attempt, ...result });
  }
  // Steering can request a stop when owner work has waited beyond the grace period.
  return {
    turns: changed ? await syncTurns(db, identity) : live,
    inputs,
    // A host with live turns reconciles on its regular cycle, so only an idle one needs the time.
    nextAvailableAt: live.length ? null : await nextAvailableAt(db, identity, now),
  };
}
