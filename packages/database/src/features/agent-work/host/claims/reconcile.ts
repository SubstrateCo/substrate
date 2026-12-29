import type {
  HostCommandBody,
  HostReconcileInput,
  HostReconcileResult,
} from "@substrate/contracts/agent-work/control";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { deviceAuthority, type ResolvedDeviceIdentity } from "../../../../core/session/device";
import { AccessDeniedError } from "../../../../errors";
import { attentionHold } from "../../admission/activity";
import { nextAutomaticStart } from "../../admission/device-budget";
import { inStates } from "../../machine-sql";
import { claimableStatuses } from "../../queue/items";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { failWork, workflow, step } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { expiredLease, turnAgent } from "../leases/lease";
import { steerTurnsWithChangesEffect } from "../steering/steer";
import { hostTurnsWhere } from "../views";
import { claimableItem, claimTurnIdsEffect, homelessWithWork } from "./claim";
import { and, eq, exists, gt, isNull, ne, or, sql } from "drizzle-orm";
import { Effect } from "effect";

function leasedToDevice(identity: ResolvedDeviceIdentity) {
  return and(
    eq(agentTurns.leaseDeviceId, identity.deviceId),
    eq(agentTurns.ownerUserId, identity.userId),
    eq(agentTurns.organizationId, identity.organizationId),
    inStates(agentTurns.status, liveStatuses),
  );
}

export function syncTurns(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  return hostTurnsWhere(db, leasedToDevice(identity));
}

function deviceQueue(identity: ResolvedDeviceIdentity) {
  return and(
    eq(agentWorkItems.organizationId, identity.organizationId),
    eq(agentWorkItems.ownerUserId, identity.userId),
    eq(userAgents.userId, identity.userId),
    eq(userAgents.organizationId, identity.organizationId),
    isNull(userAgents.deletedAt),
    sql`${userAgents.enabled} = true`,
    or(eq(userAgents.homeDeviceId, identity.deviceId), isNull(userAgents.homeDeviceId)),
    inStates(agentWorkItems.status, claimableStatuses),
  );
}

/**
 * The first future time, in whole milliseconds rounded up, at which a queued item of an agent the
 * device runs or would adopt becomes available. A timer set for it never fires before the item is.
 */
function nextAvailableMs(db: DatabaseExecutor, identity: ResolvedDeviceIdentity, now: Date) {
  const ready = sql`case when ${agentWorkItems.lane} = 'owner' or
    (${agentWorkItems.source} = 'subscription_review' and ${agentWorkItems.sourceRef}->>'reason' = 'setup')
    then ${agentWorkItems.availableAt} else greatest(${agentWorkItems.availableAt}, ${nextAutomaticStart()}) end`;
  const next = db
    .select({ at: sql`min(${ready})` })
    .from(agentWorkItems)
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .innerJoin(desktopDevices, eq(desktopDevices.id, identity.deviceId))
    .where(
      and(
        deviceQueue(identity),
        ne(agentWorkItems.source, "epoch"),
        sql`(${attentionHold(db, "claim")}) is null`,
        gt(ready, now.toISOString()),
      ),
    );
  return sql`CEIL(EXTRACT(EPOCH FROM (${next})) * 1000)::float8`;
}

const isoOrNull = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? null : new Date(ms).toISOString();

const nextAvailableAt = Effect.fn("nextAvailableAt")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now = new Date(),
) {
  const [row] = yield* step(() =>
    db.execute<{ next: number | null }>(
      sql`SELECT ${nextAvailableMs(db, identity, now)} AS "next"`,
    ),
  );
  return isoOrNull(row?.next);
});

/**
 * Whether a reconciliation that reports no turns has anything to do: work to claim or adopt, an
 * expired lease of the owner to sweep, or a live turn leased to the device. Also when the next
 * queued item becomes available. An empty queue needs no delivery or scheduling rules.
 */
const probeHostEffect = Effect.fn("probeHost")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now = new Date(),
) {
  const queued = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .where(and(deviceQueue(identity), ne(agentWorkItems.source, "epoch")));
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
  const otherWork = or(exists(homeless), exists(expired), exists(leased));
  const device = db
    .select({ id: desktopDevices.id })
    .from(desktopDevices)
    .where(deviceAuthority(db, identity));
  const authority = identity.runtimeEpoch === undefined ? sql`` : sql`WHERE ${exists(device)}`;
  const [probe] = yield* step(() =>
    db.execute<{ work: boolean | null }>(
      sql`SELECT CASE WHEN ${exists(queued)} THEN NULL ELSE ${otherWork} END AS work ${authority}`,
    ),
  );
  if (!probe) return yield* failWork(new AccessDeniedError());
  if (probe.work !== null) return { work: probe.work, nextAvailableAt: null };

  // Recheck all branches in the same snapshot as the timer when the queue is populated.
  const claimable = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(claimableItem(db, identity, now));
  const [row] = yield* step(() =>
    db.execute<{ work: boolean; next: number | null }>(
      sql`SELECT (${exists(claimable)} OR ${otherWork}) AS "work", ${nextAvailableMs(db, identity, now)} AS "next" ${authority}`,
    ),
  );
  if (!row) return yield* failWork(new AccessDeniedError());
  return { work: row.work, nextAvailableAt: isoOrNull(row.next) };
});

export const probeHost = workflow(probeHostEffect);

/** One transaction chooses new work and input for the device's current attempts. */
const reconcileHostEffect = Effect.fn("reconcileHost")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: HostCommandBody<HostReconcileInput>,
  now = new Date(),
) {
  const known = yield* claimTurnIdsEffect(
    db,
    identity,
    { busySessionIds: input.busySessionIds },
    now,
  );
  const live = yield* step(() => syncTurns(db, identity));
  const reported = new Map(input.turns.map((turn) => [turn.turnId, turn]));
  const steered = live.flatMap(({ turn }) => {
    const facts = reported.get(turn.id);
    if (!facts || facts.attempt !== turn.attempt || turn.status === "stopping") return [];
    return [{ turnId: turn.id, input: facts }];
  });
  const inputs: HostReconcileResult["inputs"] = [];
  let changed = false;
  const results = steered.length
    ? yield* steerTurnsWithChangesEffect(db, identity, steered, now, known)
    : [];
  for (const [index, { changed: turnChanged, ...result }] of results.entries()) {
    const { turnId, input: facts } = steered[index]!;
    changed ||= turnChanged;
    if (result.items.length || result.waiting)
      inputs.push({ turnId, attempt: facts.attempt, ...result });
  }
  return {
    turns: changed ? yield* step(() => syncTurns(db, identity)) : live,
    inputs,
    nextAvailableAt: live.length ? null : yield* nextAvailableAt(db, identity, now),
  };
});

export const reconcileHost: (
  ...args: Parameters<typeof reconcileHostEffect>
) => Promise<HostReconcileResult> = workflow(reconcileHostEffect);
