import {
  inboxLaneAgingMs,
  inboxLanes,
  isOwnerRequestedRef,
  subscriptionEarliestStart,
  subscriptionTiming,
} from "@substrate/contracts/agent-work";
import type { HostTurn } from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { harnessAgent, userAgents } from "../../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../../core/devices/schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { fenceDeviceClaim, type ResolvedDeviceIdentity } from "../../../../core/session/device";
import { activeChannel } from "../../../messaging/channel-record";
import { deliverable } from "../../admission/activity";
import { automaticClaimCapacity } from "../../admission/device-budget";
import { homedAgentIds } from "../../device/device";
import { oneTaskAtATime } from "../../device/home";
import { hintAgentWork } from "../../hints";
import { inStates } from "../../machine-sql";
import {
  claimableStatuses,
  setItemStatusEffect,
  startingSources,
  type ItemRow,
} from "../../queue/items";
import { folderKey, setSessionStatus } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { retireInvalidObjectWorkBindings } from "../../subscriptions/object-binding-live";
import { hasObjectWorkBindings } from "../../subscriptions/object-binding-work";
import { agentSubscriptions } from "../../subscriptions/subscriptions.schema";
import { agentTurns } from "../../turns/turns.schema";
import { workflow, step } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { sweepExpiredLeasesEffect } from "../leases/lease";
import { leaseUntil } from "../leases/lease-time";
import { hostTurns } from "../views";
import { availableSlots } from "./execution-slots";
import {
  deferSubscriptionItemsEffect,
  loadClaimSubscriptionsEffect,
  prepareSessionClaimEffect,
  refreshWeeklyReviewForClaimEffect,
} from "./prepare";
import {
  and,
  eq,
  exists,
  inArray,
  isNull,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { Effect } from "effect";

export function backgroundSlot(slot: number, limit: number | null) {
  return limit === null || slot < (limit >= 3 ? limit - 1 : limit);
}
const turnBatchLimit = 20;

export function requestedInput({ sourceRef }: Pick<ItemRow, "sourceRef">) {
  return isOwnerRequestedRef(sourceRef);
}

export interface ClaimOptions {
  busySessionIds?: string[];
  batchLimit?: number;
}

/** A subscription turn takes one turn of its burst: the burst is whole again one refill later. */
function takeBurst(now: Date) {
  const refill = Object.entries(subscriptionTiming.refillMs)
    .map(([scope, ms]) => `WHEN '${scope}' THEN ${ms}`)
    .join(" ");
  return sql<Date>`GREATEST(${agentSubscriptions.burstFullAt}, ${now.toISOString()}::timestamptz)
    + (CASE ${agentSubscriptions.scope} ${sql.raw(refill)} END) * interval '1 millisecond'`;
}

const candidateColumns = {
  id: agentWorkItems.id,
  lane: agentWorkItems.lane,
  status: agentWorkItems.status,
  sourceRef: agentWorkItems.sourceRef,
  deadlineAt: agentWorkItems.deadlineAt,
  availableAt: agentWorkItems.availableAt,
  createdAt: agentWorkItems.createdAt,
};
type Candidate = Pick<ItemRow, keyof typeof candidateColumns>;

function effectiveLane(item: Candidate, now: Date) {
  const lane = inboxLanes.indexOf(item.lane);
  if (item.lane !== "background") return lane;
  const waited = Math.max(0, now.getTime() - item.availableAt.getTime());
  return Math.max(0, lane - Math.floor(waited / inboxLaneAgingMs));
}

function itemOrder(a: Candidate, b: Candidate) {
  const front =
    Number(b.status === "confirmed_unconsumed") - Number(a.status === "confirmed_unconsumed");
  const aTime =
    a.sourceRef.source === "subscription_event" && a.sourceRef.thread
      ? a.deadlineAt
      : a.availableAt;
  const bTime =
    b.sourceRef.source === "subscription_event" && b.sourceRef.thread
      ? b.deadlineAt
      : b.availableAt;
  return (
    front ||
    aTime.getTime() - bTime.getTime() ||
    a.availableAt.getTime() - b.availableAt.getTime() ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

/** An agent of the device's user without a home that has work available now. */
export function homelessWithWork(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now: Date,
) {
  return and(
    eq(userAgents.userId, identity.userId),
    eq(userAgents.organizationId, identity.organizationId),
    // Implicit adoption is a compatibility convenience only for a sole bundled desktop.
    exists(
      db
        .select({ id: desktopDevices.id })
        .from(desktopDevices)
        .where(
          and(
            eq(desktopDevices.id, identity.deviceId),
            eq(desktopDevices.userId, identity.userId),
            eq(desktopDevices.deviceKind, "desktop_bundled"),
            isNull(desktopDevices.revokedAt),
          ),
        ),
    ),
    sql`(select count(*) from ${desktopDevices} where ${desktopDevices.userId} = ${identity.userId} and ${desktopDevices.revokedAt} is null) = 1`,
    isNull(userAgents.homeDeviceId),
    isNull(userAgents.deletedAt),
    // An external agent has no home by its kind, and never gets work items.
    harnessAgent,
    exists(
      db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(
            eq(agentWorkItems.userAgentId, userAgents.id),
            eq(agentWorkItems.organizationId, identity.organizationId),
            inStates(agentWorkItems.status, claimableStatuses),
            lte(agentWorkItems.availableAt, now),
          ),
        ),
    ),
  );
}

/** A queued item that the device could claim now, ignoring live sessions and locks. */
export function claimableItem(db: DatabaseExecutor, identity: ResolvedDeviceIdentity, now: Date) {
  // An epoch is a context-change marker, not a reason to start a model on its own.
  const demand = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.organizationId, identity.organizationId),
        eq(agentWorkItems.sessionId, agentSessions.id),
        inStates(agentWorkItems.status, claimableStatuses),
        inArray(agentWorkItems.source, startingSources),
        ne(agentWorkItems.source, "epoch"),
        deliverable(db, identity.deviceId, "start"),
        lte(agentWorkItems.availableAt, now),
      ),
    );
  return and(
    eq(agentWorkItems.organizationId, identity.organizationId),
    eq(agentWorkItems.ownerUserId, identity.userId),
    inArray(agentWorkItems.userAgentId, homedAgentIds(db, identity, identity.deviceId)),
    inStates(agentWorkItems.status, claimableStatuses),
    inArray(agentWorkItems.source, startingSources),
    deliverable(db, identity.deviceId),
    or(ne(agentWorkItems.source, "epoch"), exists(demand)),
    lte(agentWorkItems.availableAt, now),
    ne(agentSessions.status, "closed"),
    activeChannel(agentSessions.originConversationId),
    activeChannel(agentSessions.destinationConversationId),
  );
}

/** Work items with their session and their agent's turn limit. */
export function itemsWithSessions(db: DatabaseExecutor) {
  return db
    .select({
      item: agentWorkItems,
      session: agentSessions,
      agentLimit: userAgents.maxConcurrentTurns,
    })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId));
}

// Called in the same transaction as the first successful assigned → running transition.
export const chargeSubscriptionStart = Effect.fn("chargeSubscriptionStart")(function* (
  db: DatabaseExecutor,
  turn: { userAgentId: string; sessionId: string },
  subscriptionId: string,
  now: Date,
) {
  const [subscription] = yield* step(() =>
    db
      .update(agentSubscriptions)
      .set({ lastFiredAt: now, burstFullAt: takeBurst(now) })
      .where(
        and(
          eq(agentSubscriptions.id, subscriptionId),
          eq(agentSubscriptions.userAgentId, turn.userAgentId),
        ),
      )
      .returning(),
  );
  const earliestStart =
    subscription && subscriptionEarliestStart(subscription.scope, subscription.burstFullAt);
  if (earliestStart) yield* deferSubscriptionItemsEffect(db, turn.sessionId, earliestStart);
});

const adoptHomeless = Effect.fn("adoptHomeless")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  now: Date,
) {
  const adopted = yield* step(() =>
    db
      .update(userAgents)
      .set({ homeDeviceId: identity.deviceId })
      .where(homelessWithWork(db, identity, now))
      .returning({ id: userAgents.id }),
  );
  if (adopted.length)
    effectsFor(db).hint({ audience: realtimeKeys.user(identity.userId), domain: "agents" });
});

const claimTurnsEffect = Effect.fn("claimTurns")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  options: ClaimOptions = {},
  now = new Date(),
) {
  const { claimed } = yield* claimTurnIdsEffect(db, identity, options, now);
  return yield* step(() => hostTurns(db, claimed));
});

export const claimTurns: (...args: Parameters<typeof claimTurnsEffect>) => Promise<HostTurn[]> =
  workflow(claimTurnsEffect);

/**
 * The turns claimed now, and, after the claim, the sessions of every live turn leased to the
 * device and the execution slots of every live turn of the owner, in any organization.
 */
export const claimTurnIdsEffect = Effect.fn("claimTurnIds")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  options: ClaimOptions = {},
  now = new Date(),
) {
  const limit = options.batchLimit ?? turnBatchLimit;
  if (identity.runtimeEpoch !== undefined) yield* step(() => fenceDeviceClaim(db, identity));
  yield* sweepExpiredLeasesEffect(db, now, { ownerUserId: identity.userId });
  yield* adoptHomeless(db, identity, now);
  // The unique agent slot index arbitrates concurrent claims.
  const [occupancy] = yield* step(() =>
    db
      .select({
        turns: sql<
          Pick<
            typeof agentTurns.$inferSelect,
            "sessionId" | "leaseDeviceId" | "organizationId" | "userAgentId" | "executionSlot"
          >[]
        >`coalesce(jsonb_agg(jsonb_build_object(
          'sessionId', ${agentTurns.sessionId},
          'leaseDeviceId', ${agentTurns.leaseDeviceId},
          'organizationId', ${agentTurns.organizationId},
          'userAgentId', ${agentTurns.userAgentId},
          'executionSlot', ${agentTurns.executionSlot}
        )), '[]'::jsonb)`,
        hasObjectBindings: hasObjectWorkBindings(identity),
        exclusiveDevice: oneTaskAtATime(identity.deviceId),
      })
      .from(agentTurns)
      .where(
        and(eq(agentTurns.ownerUserId, identity.userId), inStates(agentTurns.status, liveStatuses)),
      ),
  );
  if (occupancy!.hasObjectBindings)
    yield* step(() => retireInvalidObjectWorkBindings(db, identity));
  const live = occupancy!.turns;
  const claimed: string[] = [];
  const done = () => ({
    claimed,
    deviceTurns: live.flatMap((turn) =>
      turn.leaseDeviceId === identity.deviceId ? [{ sessionId: turn.sessionId }] : [],
    ),
    ownerTurns: live,
  });
  const exclusiveDevice = occupancy!.exclusiveDevice;
  // Let existing work drain. The partial unique index handles racing claims and retries.
  if (exclusiveDevice && live.some((turn) => turn.leaseDeviceId === identity.deviceId))
    return done();
  const busy = [...live.map((turn) => turn.sessionId), ...(options.busySessionIds ?? [])];
  const eligible = and(
    claimableItem(db, identity, now),
    busy.length ? notInArray(sql`${agentSessions.id}::text`, busy) : undefined,
    or(
      eq(agentSessions.kind, "memory"),
      notExists(
        db
          .select({ id: agentTurns.id })
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.sessionId, agentSessions.id),
              sql`${agentTurns.status} = 'needs_attention'`,
            ),
          ),
      ),
    ),
  );
  // Rank all eligible sessions before taking locks. A row limit here could hide older
  // background work or a direct request behind a large backlog in another session.
  const rows = yield* step(() =>
    db
      .select({
        item: candidateColumns,
        sessionId: agentSessions.id,
        kind: agentSessions.kind,
        agentId: userAgents.id,
        agentLimit: userAgents.maxConcurrentTurns,
      })
      .from(agentWorkItems)
      .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
      .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
      .where(eligible),
  );
  if (!rows.length) return done();
  const groups = Map.groupBy(rows, (row) => row.sessionId);
  const ranked = [...groups.values()].map((group) => {
    const row = group[0]!;
    const items = group.map(({ item }) => item).sort(itemOrder);
    const best = items.reduce((a, b) =>
      (effectiveLane(a, now) - effectiveLane(b, now) || itemOrder(a, b)) <= 0 ? a : b,
    );
    return {
      row,
      items,
      best,
      lane: effectiveLane(best, now),
      rank: Number(row.kind === "memory"),
    };
  });
  ranked.sort((a, b) => a.lane - b.lane || a.rank - b.rank || itemOrder(a.best, b.best));
  let capacity: number | undefined;
  for (const { row, items } of ranked) {
    const occupied = live.flatMap((other) =>
      other.userAgentId === row.agentId ? [{ slot: other.executionSlot }] : [],
    );
    const slots = availableSlots(occupied, row.agentLimit);
    if (!slots.length) continue;
    const requested = items.filter(requestedInput);
    const rotation = items.find((item) => item.sourceRef.source === "epoch");
    const automatic = !!rotation || !requested.length;
    if (automatic) {
      if (!slots.some((slot) => backgroundSlot(slot, row.agentLimit))) continue;
      capacity ??= yield* automaticClaimCapacity(db, identity.deviceId, now);
      if (!capacity) continue;
    }
    const subscription = items.some((item) => item.sourceRef.source === "subscription_event");
    // Subscription preparation can drop or defer a whole group. Other sessions only
    // need the leading batch and any epoch marker that must run before it.
    let candidates = items;
    if (!subscription) {
      const work = requested.length
        ? requested
        : items.filter((item) => item.sourceRef.source !== "epoch");
      candidates = work.slice(0, work[0]?.sourceRef.source === "routine" ? 1 : limit);
      if (rotation) candidates.push(rotation);
    }
    const locked = yield* step(() =>
      itemsWithSessions(db)
        .where(
          and(
            eligible,
            inArray(
              agentWorkItems.id,
              candidates.map((item) => item.id),
            ),
          ),
        )
        .orderBy(agentWorkItems.id)
        .for("update", { of: agentWorkItems, skipLocked: true }),
    );
    // Never let a partial claim bypass a locked epoch or a higher-priority input.
    if (!locked.length || locked.length !== candidates.length) {
      // A competing claim may already be using one of the device's remaining starts.
      if (automatic && capacity !== undefined) capacity--;
      continue;
    }
    const group = {
      session: locked[0]!.session,
      agentLimit: locked[0]!.agentLimit,
      items: locked.map(({ item }) => item).sort(itemOrder),
    };
    const subscriptions = yield* loadClaimSubscriptionsEffect(db, locked);
    const prepared = yield* prepareSessionClaimEffect(db, group, subscriptions, limit, now);
    if (!prepared) continue;
    const agentSlots = availableSlots(occupied, group.agentLimit).filter(
      (slot) => !prepared.automatic || backgroundSlot(slot, group.agentLimit),
    );
    if (!agentSlots.length) continue;
    const reviewReady = yield* refreshWeeklyReviewForClaimEffect(
      db,
      group.session,
      prepared.batch[0]!,
      now,
    );
    if (!reviewReady) continue;

    const folder = folderKey(group.session);
    let turn: { id: string; executionSlot: number } | undefined;
    for (const executionSlot of agentSlots) {
      const id = Bun.randomUUIDv7();
      [turn] = yield* step(() =>
        db
          .insert(agentTurns)
          .values({
            id,
            organizationId: group.session.organizationId,
            userAgentId: group.session.userAgentId,
            agentActorEntityId: group.session.agentActorEntityId,
            ownerUserId: group.session.ownerUserId,
            sessionId: group.session.id,
            goalTurnId: prepared.batch[0]?.goalTurnId,
            collaborationRootTurnId:
              prepared.batch[0]?.collaborationRootTurnId ??
              (group.session.kind === "memory" ? null : id),
            folderKey: folder,
            executionSlot,
            exclusiveDevice,
            kind: prepared.interactive ? "interactive" : "unattended",
            handoff: prepared.handoff,
            resetGeneration: group.session.resetGeneration,
            resumesTurnId: prepared.resumesTurnId,
            leaseDeviceId: identity.deviceId,
            leaseExpiresAt: leaseUntil(now),
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: agentTurns.id, executionSlot: agentTurns.executionSlot }),
      );
      if (turn) break;
    }
    if (!turn) continue;
    if (prepared.automatic && capacity !== undefined) capacity--;
    live.push({
      sessionId: group.session.id,
      leaseDeviceId: identity.deviceId,
      organizationId: group.session.organizationId,
      userAgentId: group.session.userAgentId,
      executionSlot: turn.executionSlot,
    });
    const submitted: Parameters<typeof setItemStatusEffect>[3] = {
      turnId: turn.id,
      held: false,
    };
    if (prepared.sealedThreadRef) submitted.sourceRef = prepared.sealedThreadRef;
    yield* setItemStatusEffect(
      db,
      prepared.batch.map((item) => item.id),
      "submit",
      submitted,
    );
    yield* step(() => setSessionStatus(db, group.session.id, "work", now));
    claimed.push(turn.id);
    if (exclusiveDevice) break;
  }
  if (claimed.length) hintAgentWork(db, identity, "host");
  return done();
});
