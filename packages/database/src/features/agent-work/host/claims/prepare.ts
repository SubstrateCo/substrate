import {
  isOwnerRequestedRef,
  subscriptionEarliestStart,
  triggerRegistry,
  type SubscriptionScope,
  type SubscriptionStatus,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { compatibleGoalItems } from "../../admission/goal-budget";
import { setItemStatusEffect, type ItemRow } from "../../queue/items";
import type { SessionRow } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { currentWeeklyBodyEffect } from "../../subscriptions/review/review";
import { agentSubscriptions } from "../../subscriptions/subscriptions.schema";
import { step, type WorkFailure } from "../../workflow";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";

export interface ClaimSubscriptionState {
  id: string;
  scope: SubscriptionScope;
  burstFullAt: Date | null;
  status: SubscriptionStatus;
  expiresAt: Date | null;
}

export interface SessionClaimGroup {
  session: SessionRow;
  items: ItemRow[];
  agentLimit: number | null;
}

export interface PreparedSessionClaim {
  batch: ItemRow[];
  interactive: boolean;
  automatic: boolean;
  handoff: boolean;
  resumesTurnId: string | null;
  sealedThreadRef?: Extract<ItemRow["sourceRef"], { source: "subscription_event" }>;
}

export const deferSubscriptionItemsEffect = Effect.fn("deferSubscriptionItems")(function* (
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

export const loadClaimSubscriptionsEffect = Effect.fn("loadClaimSubscriptions")(function* (
  db: DatabaseExecutor,
  rows: readonly { item: ItemRow }[],
): Effect.fn.Return<Map<string, ClaimSubscriptionState>, WorkFailure> {
  const ids = [
    ...new Set(
      rows.flatMap(({ item }) =>
        item.sourceRef.source === "subscription_event" ? [item.sourceRef.subscriptionId] : [],
      ),
    ),
  ];
  if (!ids.length) return new Map<string, ClaimSubscriptionState>();
  const found = yield* step(() =>
    db
      .select({
        id: agentSubscriptions.id,
        scope: agentSubscriptions.scope,
        burstFullAt: agentSubscriptions.burstFullAt,
        status: agentSubscriptions.status,
        expiresAt: agentSubscriptions.expiresAt,
      })
      .from(agentSubscriptions)
      .where(inArray(agentSubscriptions.id, ids)),
  );
  return new Map(found.map((row) => [row.id, row]));
});

/** Filters ended/rate-limited subscription items out of a candidate session group. */
const filterSubscriptionItemsEffect = Effect.fn("filterSubscriptionItems")(function* (
  db: DatabaseExecutor,
  group: SessionClaimGroup,
  subscriptions: ReadonlyMap<string, ClaimSubscriptionState>,
  hasRotation: boolean,
  now: Date,
): Effect.fn.Return<ItemRow[], WorkFailure> {
  const subRef = group.items.find((item) => item.source === "subscription_event")?.sourceRef;
  if (subRef?.source !== "subscription_event") return group.items;

  const subscription = subscriptions.get(subRef.subscriptionId);
  const ended =
    !subscription ||
    subscription.status !== "active" ||
    (subscription.expiresAt !== null && subscription.expiresAt <= now);
  if (ended) {
    const endedIds = group.items.flatMap((item) =>
      item.source === "subscription_event" ? [item.id] : [],
    );
    yield* setItemStatusEffect(db, endedIds, "drop", { reason: "subscription_ended" });
    return group.items.filter((item) => item.source !== "subscription_event");
  }

  const earliestStart = subscriptionEarliestStart(subscription.scope, subscription.burstFullAt);
  if (!hasRotation && earliestStart && earliestStart > now) {
    yield* deferSubscriptionItemsEffect(db, group.session.id, earliestStart);
    return group.items.filter((item) => item.source !== "subscription_event");
  }
  return group.items;
});

/** Selects a compatible batch of items for a single turn according to trigger priority rules. */
function selectClaimBatch(
  items: ItemRow[],
  limit: number,
  rotation: ItemRow | undefined,
): ItemRow[] {
  const requested = items.filter(({ sourceRef }) => isOwnerRequestedRef(sourceRef));
  const subRef = items.find((item) => item.source === "subscription_event")?.sourceRef;
  let batch = items.slice(0, limit);
  if (rotation) batch = [rotation];
  else if (requested.length) batch = requested.slice(0, limit);
  else if (
    batch[0]?.source === "routine" ||
    batch[0]?.source === "subscription_review" ||
    (subRef?.source === "subscription_event" && subRef.thread)
  )
    batch = batch.slice(0, 1);
  else batch = batch.filter((item) => item.source !== "subscription_review");
  return compatibleGoalItems(batch);
}

/** Refreshes a queued weekly subscription review's evidence snapshot right before claim. */
export const refreshWeeklyReviewForClaimEffect = Effect.fn("refreshWeeklyReviewForClaim")(
  function* (
    db: DatabaseExecutor,
    session: SessionRow,
    review: ItemRow,
    now: Date,
  ): Effect.fn.Return<boolean, WorkFailure> {
    const first = review.sourceRef;
    if (first.source !== "subscription_review" || first.reason !== "weekly") return true;
    const snapshot = yield* currentWeeklyBodyEffect(
      db,
      session,
      session.originConversationId,
      first.period,
      review.createdAt,
      now,
    );
    if (snapshot === null) {
      yield* setItemStatusEffect(db, [review.id], "drop", { reason: "review_no_longer_due" });
      return false;
    }
    if (snapshot.body !== review.body || !isDeepStrictEqual(snapshot.sourceRef, review.sourceRef))
      yield* step(() =>
        db.update(agentWorkItems).set(snapshot).where(eq(agentWorkItems.id, review.id)),
      );
    return true;
  },
);

/**
 * Prepares a session's queued items for claiming: enforces subscription liveness and GCRA burst
 * deferral, chooses a compatible batch, and computes turn mode/metadata.
 */
export const prepareSessionClaimEffect = Effect.fn("prepareSessionClaim")(function* (
  db: DatabaseExecutor,
  group: SessionClaimGroup,
  subscriptions: ReadonlyMap<string, ClaimSubscriptionState>,
  limit: number,
  now: Date,
): Effect.fn.Return<PreparedSessionClaim | null, WorkFailure> {
  const rotation = group.items.find((item) => item.source === "epoch");
  const liveItems = yield* filterSubscriptionItemsEffect(
    db,
    group,
    subscriptions,
    Boolean(rotation),
    now,
  );
  if (!liveItems.length) return null;

  const batch = selectClaimBatch(liveItems, limit, rotation);
  if (!batch.length) return null;

  const interactive =
    group.session.kind !== "memory" &&
    !rotation &&
    batch.some((item) => triggerRegistry[item.source].turnMode === "interactive");
  const recovery = batch.find((item) => item.sourceRef.source === "recovery");
  const automatic = !batch.some(({ sourceRef }) => isOwnerRequestedRef(sourceRef));
  const first = batch[0]!.sourceRef;
  const sealedThreadRef: PreparedSessionClaim["sealedThreadRef"] =
    first.source === "subscription_event" && first.thread
      ? { ...first, thread: { ...first.thread, sealed: true } }
      : undefined;

  return {
    batch,
    interactive,
    automatic,
    handoff: Boolean(rotation),
    resumesTurnId: recovery?.sourceRef.source === "recovery" ? recovery.sourceRef.turnId : null,
    sealedThreadRef,
  };
});
