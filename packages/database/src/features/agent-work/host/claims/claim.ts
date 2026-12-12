import {
  inboxLaneAgingMs,
  inboxLanes,
  subscriptionEarliestStart,
  subscriptionTiming,
  triggerRegistry,
} from "@substrate/contracts/agent-work";
import type { HostTurn } from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../../core/actors/access";
import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { activeChannel } from "../../../messaging/channel-record";
import { deliverable } from "../../admission/activity";
import { automaticStartAllowedEffect } from "../../admission/device-budget";
import { compatibleGoalItems } from "../../admission/goal-budget";
import {
  claimableStatuses,
  setItemStatusEffect,
  startingSources,
  type ItemRow,
} from "../../queue/items";
import { folderKey, setSessionStatus, type SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { validRoutine } from "../../routines/limits";
import { agentRoutines } from "../../routines/routines.schema";
import { currentWeeklyBodyEffect } from "../../subscriptions/review/review";
import { agentSubscriptions } from "../../subscriptions/subscriptions.schema";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { sweepExpiredLeasesEffect } from "../leases/lease";
import { leaseUntil } from "../leases/lease-time";
import { hostTurns } from "../views";
import { availableSlots } from "./execution-slots";
import { and, eq, exists, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

export const deviceTurnCap = 3;
export function backgroundSlot(slot: number, cap = deviceTurnCap) {
  return cap === 1 || slot < cap - 1;
}
const turnBatchLimit = 20;

export function requestedInput({ sourceRef: ref }: Pick<ItemRow, "sourceRef">) {
  return (
    ["owner_message", "answer", "approval_result", "record_event"].includes(ref.source) ||
    (ref.source === "subscription_review" && ref.reason === "setup")
  );
}

export interface ClaimOptions {
  busySessionIds?: string[];
  deviceCap?: number;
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

function effectiveLane(item: ItemRow, now: Date) {
  const lane = inboxLanes.indexOf(item.lane);
  if (item.lane !== "background") return lane;
  const waited = Math.max(0, now.getTime() - item.availableAt.getTime());
  return Math.max(0, lane - Math.floor(waited / inboxLaneAgingMs));
}

function itemOrder(a: ItemRow, b: ItemRow) {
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

function homedEnabledAgents(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  return db
    .select({ id: userAgents.id })
    .from(userAgents)
    .innerJoin(actors, eq(actors.userAgentId, userAgents.id))
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.homeDeviceId, identity.deviceId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        eq(actors.organizationId, identity.organizationId),
        activeActorCondition(),
      ),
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
    isNull(userAgents.homeDeviceId),
    isNull(userAgents.deletedAt),
    exists(
      db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(
            eq(agentWorkItems.userAgentId, userAgents.id),
            eq(agentWorkItems.organizationId, identity.organizationId),
            inArray(agentWorkItems.status, claimableStatuses),
            lte(agentWorkItems.availableAt, now),
          ),
        ),
    ),
  );
}

/** A queued item that the device could claim now, ignoring live sessions and locks. */
export function claimableItem(db: DatabaseExecutor, identity: ResolvedDeviceIdentity, now: Date) {
  return and(
    eq(agentWorkItems.organizationId, identity.organizationId),
    eq(agentWorkItems.ownerUserId, identity.userId),
    inArray(agentWorkItems.userAgentId, homedEnabledAgents(db, identity)),
    inArray(agentWorkItems.status, claimableStatuses),
    inArray(agentWorkItems.source, startingSources),
    deliverable(db, identity.deviceId),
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

const deferSubscriptionItems = Effect.fn("deferSubscriptionItems")(function* (
  db: DatabaseExecutor,
  sessionId: string,
  earliestStart: Date,
) {
  yield* step(() =>
    db
      .update(agentWorkItems)
      .set({
        availableAt: earliestStart,
        deadlineAt: sql`GREATEST(${agentWorkItems.deadlineAt}, ${earliestStart.toISOString()}::timestamptz)`,
      })
      .where(
        and(
          eq(agentWorkItems.sessionId, sessionId),
          eq(agentWorkItems.source, "subscription_event"),
          eq(agentWorkItems.status, "pending"),
          isNull(agentWorkItems.turnId),
          lt(agentWorkItems.availableAt, earliestStart),
        ),
      ),
  );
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

export function claimTurns(...args: Parameters<typeof claimTurnsEffect>): Promise<HostTurn[]> {
  return runWorkflow(claimTurnsEffect(...args));
}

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
  const cap = options.deviceCap ?? deviceTurnCap;
  const limit = options.batchLimit ?? turnBatchLimit;
  yield* sweepExpiredLeasesEffect(db, now, { ownerUserId: identity.userId });
  yield* adoptHomeless(db, identity, now);
  // The unique slot indexes arbitrate concurrent claims.
  const live = yield* step(() =>
    db
      .select({
        sessionId: agentTurns.sessionId,
        leaseDeviceId: agentTurns.leaseDeviceId,
        organizationId: agentTurns.organizationId,
        userAgentId: agentTurns.userAgentId,
        executionSlot: agentTurns.executionSlot,
        deviceSlot: agentTurns.deviceSlot,
      })
      .from(agentTurns)
      .where(
        and(eq(agentTurns.ownerUserId, identity.userId), inArray(agentTurns.status, liveStatuses)),
      ),
  );
  const claimed: string[] = [];
  let subscriptionFired = false;
  const done = () => ({
    claimed,
    deviceTurns: live.flatMap((turn) =>
      turn.leaseDeviceId === identity.deviceId ? [{ sessionId: turn.sessionId }] : [],
    ),
    ownerTurns: live,
  });
  const driven = live.filter((turn) => turn.leaseDeviceId === identity.deviceId);
  let free = cap - driven.length;
  if (free <= 0) return done();
  const busy = new Set([...live.map((turn) => turn.sessionId), ...(options.busySessionIds ?? [])]);
  const rows = yield* step(() =>
    itemsWithSessions(db)
      .where(claimableItem(db, identity, now))
      .for("update", { of: agentWorkItems, skipLocked: true }),
  );
  if (!rows.length) return done();
  const subscriptionIds = [
    ...new Set(
      rows.flatMap(({ item }) =>
        item.sourceRef.source === "subscription_event" ? [item.sourceRef.subscriptionId] : [],
      ),
    ),
  ];
  const subscriptions = new Map(
    (subscriptionIds.length
      ? yield* step(() =>
          db
            .select({
              id: agentSubscriptions.id,
              scope: agentSubscriptions.scope,
              burstFullAt: agentSubscriptions.burstFullAt,
              status: agentSubscriptions.status,
              expiresAt: agentSubscriptions.expiresAt,
            })
            .from(agentSubscriptions)
            .where(inArray(agentSubscriptions.id, subscriptionIds)),
        )
      : []
    ).map((row) => [row.id, row]),
  );
  const blocked = new Set(
    (yield* step(() =>
      db
        .select({ sessionId: agentTurns.sessionId })
        .from(agentTurns)
        .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
        .where(
          and(
            eq(agentTurns.status, "needs_attention"),
            ne(agentSessions.kind, "memory"),
            inArray(agentTurns.sessionId, [...new Set(rows.map((row) => row.session.id))]),
          ),
        ),
    )).map((row) => row.sessionId),
  );
  const groups = new Map<string, { session: SessionRow; items: ItemRow[]; agentLimit: number }>();
  for (const row of rows) {
    if (blocked.has(row.session.id)) continue;
    const group = groups.get(row.session.id) ?? {
      session: row.session,
      items: [],
      agentLimit: row.agentLimit,
    };
    group.items.push(row.item);
    groups.set(row.session.id, group);
  }
  const ranked = [...groups.values()].map((group) => {
    group.items.sort(itemOrder);
    const best = group.items.reduce((a, b) =>
      (effectiveLane(a, now) - effectiveLane(b, now) || itemOrder(a, b)) <= 0 ? a : b,
    );
    return {
      ...group,
      best,
      lane: effectiveLane(best, now),
      rank: Number(group.session.kind === "memory"),
    };
  });
  ranked.sort(
    (a, b) =>
      Number(a.rank === 2) - Number(b.rank === 2) ||
      a.lane - b.lane ||
      a.rank - b.rank ||
      itemOrder(a.best, b.best),
  );
  let automaticAllowed: boolean | undefined;
  for (const group of ranked) {
    if (free <= 0) break;
    const folder = folderKey(group.session);
    if (busy.has(group.session.id)) continue;
    const rotation = group.items.find((item) => item.source === "epoch");
    const thread = group.items.find((item) => item.source === "subscription_event")?.sourceRef;
    const subscription =
      thread?.source === "subscription_event" && subscriptions.get(thread.subscriptionId);
    if (
      thread?.source === "subscription_event" &&
      (!subscription ||
        subscription.status !== "active" ||
        (subscription.expiresAt !== null && subscription.expiresAt <= now))
    ) {
      yield* setItemStatusEffect(
        db,
        group.items.filter((item) => item.source === "subscription_event").map((item) => item.id),
        "drop",
        { reason: "subscription_ended" },
      );
      group.items = group.items.filter((item) => item.source !== "subscription_event");
      if (!group.items.length) continue;
    }
    const earliestStart =
      subscription && subscriptionEarliestStart(subscription.scope, subscription.burstFullAt);
    if (!rotation && earliestStart && earliestStart > now) {
      yield* deferSubscriptionItems(db, group.session.id, earliestStart);
      group.items = group.items.filter((item) => item.source !== "subscription_event");
      if (!group.items.length) continue;
    }
    // A direct request can use reserved capacity. Automatic inputs cannot borrow it.
    const requested = group.items.filter(requestedInput);
    let batch = group.items.slice(0, limit);
    if (rotation) batch = [rotation];
    else if (requested.length) batch = requested.slice(0, limit);
    else if (batch[0]?.source === "routine") {
      // A deferred claim may return to the queue after the scheduler has
      // superseded pending ticks. Never join that stale tick to the new run.
      const ticks = group.items.filter((item) => item.source === "routine");
      const latest = ticks.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
      yield* setItemStatusEffect(
        db,
        ticks.filter((item) => item.id !== latest.id).map((item) => item.id),
        "supersede",
      );
      batch = [latest];
    } else if (
      batch[0]?.source === "subscription_review" ||
      (thread?.source === "subscription_event" && thread.thread)
    )
      batch = batch.slice(0, 1);
    else batch = batch.filter((item) => item.source !== "subscription_review");
    batch = compatibleGoalItems(batch);
    if (!batch.length) continue;
    const interactive =
      group.session.kind !== "memory" &&
      !rotation &&
      batch.some((item) => triggerRegistry[item.source].turnMode === "interactive");
    const recovery = batch.find((item) => item.sourceRef.source === "recovery");
    const routineItem = batch.find((item) => item.sourceRef.source === "routine");
    const ref = routineItem?.sourceRef;
    const [runnable] =
      ref?.source === "routine"
        ? yield* step(() =>
            db
              .select({ enabled: agentRoutines.enabled })
              .from(agentRoutines)
              .where(
                and(
                  eq(agentRoutines.id, ref.routineId),
                  eq(agentRoutines.userAgentId, group.session.userAgentId),
                  eq(agentRoutines.revision, ref.revision),
                  validRoutine(now),
                ),
              ),
          )
        : [];
    if (runnable && !runnable.enabled) continue;
    if (ref?.source === "routine" && !runnable) {
      yield* setItemStatusEffect(
        db,
        batch.filter((item) => item.source === "routine").map((item) => item.id),
        "drop",
        { reason: "routine_ended" },
      );
      effectsFor(db).hint({
        audience: realtimeKeys.user(identity.userId),
        domain: "agent-work",
        scope: "host",
        workOrganizationId: identity.organizationId,
      });
      continue;
    }
    const automatic = !batch.some(requestedInput);
    if (automatic) {
      automaticAllowed ??= yield* automaticStartAllowedEffect(db, identity.deviceId, now);
      if (!automaticAllowed) continue;
    }
    let turn: { id: string } | undefined;
    let slots: { executionSlot: number; deviceSlot: number } | undefined;
    const agentSlots = availableSlots(
      live.flatMap((other) =>
        other.userAgentId === group.session.userAgentId ? [{ slot: other.executionSlot }] : [],
      ),
      group.agentLimit,
    );
    const deviceSlots = availableSlots(
      live.flatMap((other) =>
        other.leaseDeviceId === identity.deviceId ? [{ slot: other.deviceSlot }] : [],
      ),
      cap,
    ).filter((slot) => !automatic || backgroundSlot(slot, cap));
    if (!agentSlots.length || !deviceSlots.length) continue;
    const first = batch[0]!.sourceRef;
    if (first.source === "subscription_review" && first.reason === "weekly") {
      const review = batch[0]!;
      const body = yield* currentWeeklyBodyEffect(
        db,
        group.session,
        group.session.originConversationId,
        first.period,
        review.createdAt,
        now,
      );
      if (body === null) {
        yield* setItemStatusEffect(db, [review.id], "drop", { reason: "review_no_longer_due" });
        continue;
      }
      if (body !== review.body)
        yield* step(() =>
          db.update(agentWorkItems).set({ body }).where(eq(agentWorkItems.id, review.id)),
        );
    }
    for (const executionSlot of agentSlots) {
      for (const deviceSlot of deviceSlots) {
        slots = { executionSlot, deviceSlot };
        [turn] = yield* step(() =>
          db
            .insert(agentTurns)
            .values({
              organizationId: group.session.organizationId,
              userAgentId: group.session.userAgentId,
              agentActorEntityId: group.session.agentActorEntityId,
              ownerUserId: group.session.ownerUserId,
              sessionId: group.session.id,
              goalTurnId: batch[0]?.goalTurnId,
              folderKey: folder,
              executionSlot,
              deviceSlot,
              kind: interactive ? "interactive" : "unattended",
              handoff: Boolean(rotation),
              resetGeneration: group.session.resetGeneration,
              resumesTurnId:
                recovery?.sourceRef.source === "recovery" ? recovery.sourceRef.turnId : null,
              leaseDeviceId: identity.deviceId,
              leaseExpiresAt: leaseUntil(now),
              createdAt: now,
            })
            .onConflictDoNothing()
            .returning({ id: agentTurns.id }),
        );
        if (turn) break;
      }
      if (turn) break;
    }
    busy.add(group.session.id);
    if (!turn || !slots) continue;
    live.push({
      sessionId: group.session.id,
      leaseDeviceId: identity.deviceId,
      organizationId: group.session.organizationId,
      userAgentId: group.session.userAgentId,
      ...slots,
    });
    const submitted: Parameters<typeof setItemStatusEffect>[3] = { turnId: turn.id, held: false };
    if (first.source === "subscription_event" && first.thread)
      submitted.sourceRef = { ...first, thread: { ...first.thread, sealed: true } };
    yield* setItemStatusEffect(
      db,
      batch.map((item) => item.id),
      "submit",
      submitted,
    );
    yield* step(() => setSessionStatus(db, group.session.id, "work", now));
    const fired = batch.find((item) => item.sourceRef.source === "subscription_event")?.sourceRef;
    if (fired?.source === "subscription_event") {
      subscriptionFired = true;
      const [subscription] = yield* step(() =>
        db
          .update(agentSubscriptions)
          .set({ lastFiredAt: now, burstFullAt: takeBurst(now) })
          .where(
            and(
              eq(agentSubscriptions.id, fired.subscriptionId),
              eq(agentSubscriptions.userAgentId, group.session.userAgentId),
            ),
          )
          .returning(),
      );
      const earliestStart =
        subscription && subscriptionEarliestStart(subscription.scope, subscription.burstFullAt);
      if (earliestStart) yield* deferSubscriptionItems(db, group.session.id, earliestStart);
    }
    free--;
    claimed.push(turn.id);
  }
  if (claimed.length)
    effectsFor(db).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "agent-work",
      scope: subscriptionFired ? "host-attention" : "host",
      workOrganizationId: identity.organizationId,
    });
  return done();
});
