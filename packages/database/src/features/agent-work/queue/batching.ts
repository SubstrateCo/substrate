import {
  subscriptionLimits,
  subscriptionTiming,
  type InboxSourceRef,
} from "@substrate/contracts/agent-work";
import { threadContextBatchLimit } from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../core/executor";
import { trackWorkAdmitted } from "../analytics";
import { step, type WorkFailure } from "../workflow";
import type { ItemRow, NewWorkItem } from "./items";
import { sourceRefSql } from "./source-ref-sql";
import { agentWorkItems } from "./work-items.schema";
import { and, asc, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

const ownerMessageDebounceMs = 500;
export const ownerBatchWindowMs = 2000;

/** How subscription events batch: no turn starts before earliestStart, which the rate limit sets. */
export type SubscriptionBatch = {
  earliestStart: Date | null;
  agentHops: number;
  addressed?: boolean;
};

type SubscriptionRef = Extract<InboxSourceRef, { source: "subscription_event" }>;
type ThreadContextRef = Extract<InboxSourceRef, { source: "thread_context" }>;
type EventIds = Pick<SubscriptionRef, "activityIds" | "messageIds" | "more">;

const later = (now: Date, ms: number) => new Date(now.getTime() + ms);
const earliest = (...dates: Date[]) => new Date(Math.min(...dates.map((date) => date.getTime())));
const latest = (...dates: Date[]) => new Date(Math.max(...dates.map((date) => date.getTime())));

/** Adds event IDs to a batch. Each list keeps its first IDs up to the cap; the rest only count. */
export function subscriptionEventIds(
  current: EventIds,
  added: Pick<EventIds, "activityIds" | "messageIds">,
): EventIds {
  let { more } = current;
  const append = (list: string[], ids: string[]) => {
    const next = [...list];
    for (const id of ids) {
      if (next.includes(id)) continue;
      if (next.length < subscriptionLimits.eventIds) next.push(id);
      else more++;
    }
    return next;
  };
  return {
    activityIds: append(current.activityIds, added.activityIds),
    messageIds: append(current.messageIds, added.messageIds),
    more,
  };
}

/**
 * A batch starts one debounce after its last event and at the latest one batch window after its
 * first. The subscription's rate limit can delay it further, but never drops events.
 */
function subscriptionTimes(
  now: Date,
  firstEventAt: Date,
  batch: SubscriptionBatch | undefined,
  ref: SubscriptionRef,
  deadline?: Date,
) {
  if (batch?.addressed) {
    const availableAt = batch.earliestStart ? latest(now, batch.earliestStart) : now;
    return { availableAt, deadlineAt: availableAt };
  }
  const reply = ref.thread && !ref.thread.root;
  const end = later(
    firstEventAt,
    reply ? subscriptionTiming.replyBatchWindowMs : subscriptionTiming.batchWindowMs,
  );
  const window = deadline ? earliest(end, deadline) : end;
  const debounced = earliest(
    later(now, reply ? subscriptionTiming.replyDebounceMs : subscriptionTiming.debounceMs),
    window,
  );
  const availableAt = batch?.earliestStart ? latest(debounced, batch.earliestStart) : debounced;
  return { availableAt, deadlineAt: latest(window, availableAt) };
}

/** Computes initial `availableAt` and `deadlineAt` for a newly inserted work item. */
export function initialItemTiming(item: NewWorkItem, now: Date) {
  const ref = item.sourceRef;
  if (ref.source === "thread_context") {
    return {
      availableAt: later(now, ownerMessageDebounceMs),
      deadlineAt: later(now, ownerBatchWindowMs),
    };
  }
  if (ref.source === "subscription_event") {
    return subscriptionTimes(now, now, item.batch, ref);
  }
  const availableAt = item.availableAt ?? now;
  return { availableAt, deadlineAt: availableAt };
}

/** Joins only an unclaimed batch for the same subscription and watched thread. */
export const mergeSubscriptionEventsEffect = Effect.fn("mergeSubscriptionEvents")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
  ref: SubscriptionRef,
  now: Date,
  goalTurnId: string | null,
  collaborationRootTurnId: string | null,
) {
  const revision = ref.revision;
  if (revision === undefined) return undefined;
  for (;;) {
    const [open] = yield* step(() =>
      db
        .select()
        .from(agentWorkItems)
        .where(
          and(
            eq(agentWorkItems.sessionId, item.session.id),
            collaborationRootTurnId
              ? eq(agentWorkItems.collaborationRootTurnId, collaborationRootTurnId)
              : isNull(agentWorkItems.collaborationRootTurnId),
            goalTurnId
              ? eq(agentWorkItems.goalTurnId, goalTurnId)
              : isNull(agentWorkItems.goalTurnId),
            eq(agentWorkItems.source, "subscription_event"),
            eq(agentWorkItems.status, "pending"),
            isNull(agentWorkItems.turnId),
            eq(agentWorkItems.subscriptionId, ref.subscriptionId),
            eq(agentWorkItems.subscriptionRevision, revision),
            ref.thread
              ? and(
                  eq(sourceRefSql.threadIdText, ref.thread.id),
                  isNull(sourceRefSql.threadSealedText),
                )
              : isNull(sourceRefSql.threadPresent),
          ),
        )
        .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id))
        .limit(1),
    );
    if (open?.sourceRef.source !== "subscription_event") return undefined;
    const previousRef = open.sourceRef;
    const ids = subscriptionEventIds(open.sourceRef, ref);
    const sourceRef = { ...open.sourceRef, ...ids };
    if (open.sourceRef.thread && ref.thread)
      sourceRef.thread = {
        ...open.sourceRef.thread,
        root: open.sourceRef.thread.root || ref.thread.root,
      };
    const [updated] = yield* step(() =>
      db
        .update(agentWorkItems)
        .set({
          sourceRef,
          ...subscriptionTimes(now, open.createdAt, item.batch, sourceRef, open.deadlineAt),
          agentHops: Math.max(open.agentHops, item.batch?.agentHops ?? 0),
        })
        .where(
          and(
            eq(agentWorkItems.id, open.id),
            eq(agentWorkItems.status, "pending"),
            isNull(agentWorkItems.turnId),
            eq(agentWorkItems.sourceRef, open.sourceRef),
          ),
        )
        .returning(),
    );
    if (!updated) continue;
    const addedMessages = ref.messageIds.filter((id) => !previousRef.messageIds.includes(id));
    const addedActivities = ref.activityIds.filter((id) => !previousRef.activityIds.includes(id));
    if (addedMessages.length || addedActivities.length)
      trackWorkAdmitted(
        db,
        {
          ...updated,
          sourceRef: { ...ref, messageIds: addedMessages, activityIds: addedActivities },
        },
        now,
      );
    return updated;
  }
});

const mergeThreadContextEffect = Effect.fn("mergeThreadContext")(function* (
  db: DatabaseExecutor,
  ref: ThreadContextRef,
  now: Date,
) {
  // Only the first message owns the batch's dedupe key. Check merged IDs even after delivery.
  const duplicate = sql<boolean>`${agentWorkItems.sourceRef}->'messageIds' ?| array[${sql.join(ref.messageIds, sql`, `)}]::text[]`;
  const [open] = yield* step(() =>
    db
      .select({
        id: agentWorkItems.id,
        sourceRef: agentWorkItems.sourceRef,
        deadlineAt: agentWorkItems.deadlineAt,
        duplicate,
      })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, ref.targetTurnId),
          eq(agentWorkItems.source, "thread_context"),
          or(
            duplicate,
            and(
              eq(agentWorkItems.status, "pending"),
              gt(agentWorkItems.availableAt, now),
              sql`jsonb_array_length(${agentWorkItems.sourceRef}->'messageIds') <= ${threadContextBatchLimit - ref.messageIds.length}`,
            ),
          ),
        ),
      )
      .orderBy(desc(duplicate), asc(agentWorkItems.createdAt), asc(agentWorkItems.id))
      .limit(1),
  );
  if (open?.duplicate) return "duplicate" as const;
  if (open?.sourceRef.source !== "thread_context") return undefined;
  const previousRef = open.sourceRef;
  const messageIds = [...previousRef.messageIds, ...ref.messageIds];
  const [updated] = yield* step(() =>
    db
      .update(agentWorkItems)
      .set({
        sourceRef: { ...previousRef, messageIds },
        availableAt: earliest(later(now, ownerMessageDebounceMs), open.deadlineAt),
      })
      .where(
        and(
          eq(agentWorkItems.id, open.id),
          eq(agentWorkItems.status, "pending"),
          eq(agentWorkItems.sourceRef, previousRef),
        ),
      )
      .returning(),
  );
  if (!updated) return "retry" as const;
  trackWorkAdmitted(db, { ...updated, sourceRef: ref }, now);
  return updated;
});

export type CoalesceResult =
  | { kind: "none" }
  | { kind: "duplicate" }
  | { kind: "retry" }
  | { kind: "merged"; item: ItemRow };

/** Tries to coalesce a batchable item (`thread_context` or `subscription_event`) into a pending row. */
export const coalescePendingItemEffect = Effect.fn("coalescePendingItem")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
  now: Date,
  goalTurnId: string | null,
  collaborationRootTurnId: string | null,
): Effect.fn.Return<CoalesceResult, WorkFailure> {
  const ref = item.sourceRef;
  if (ref.source === "thread_context") {
    const merged = yield* mergeThreadContextEffect(db, ref, now);
    if (merged === "duplicate") return { kind: "duplicate" };
    if (merged === "retry") return { kind: "retry" };
    if (merged) return { kind: "merged", item: merged };
    return { kind: "none" };
  }
  if (ref.source === "subscription_event") {
    const merged = yield* mergeSubscriptionEventsEffect(
      db,
      item,
      ref,
      now,
      goalTurnId,
      collaborationRootTurnId,
    );
    if (merged) return { kind: "merged", item: merged };
  }
  return { kind: "none" };
});
