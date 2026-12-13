import {
  inboxItemMachine,
  collaborationLimits,
  inboxSources,
  sessionKeys,
  subscriptionLimits,
  subscriptionTiming,
  triggerRegistry,
  type InboxSource,
  type InboxSourceRef,
  type InboxStatus,
} from "@substrate/contracts/agent-work";
import { threadContextBatchLimit } from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../core/executor";
import { trackWorkAdmitted } from "../analytics";
import { inStates } from "../machine-sql";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step } from "../workflow";
import { agentColumns, type SessionRow } from "./sessions";
import { agentSessions } from "./sessions.schema";
import { agentWorkItems } from "./work-items.schema";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

export type ItemRow = typeof agentWorkItems.$inferSelect;
export type ItemEvent = keyof typeof inboxItemMachine.events;

const ownerMessageDebounceMs = 500;
export const ownerBatchWindowMs = 2000;

export const claimableStatuses: InboxStatus[] = ["pending", "confirmed_unconsumed"];
export const openStatuses: InboxStatus[] = [
  "pending",
  "submitted",
  "confirmed_unconsumed",
  "uncertain",
];
export const startingSources = inboxSources.filter(
  (source) => triggerRegistry[source].canStartTurn,
);
export const steerableSources = inboxSources.filter((source) => triggerRegistry[source].steerable);

const later = (now: Date, ms: number) => new Date(now.getTime() + ms);
const earliest = (...dates: Date[]) => new Date(Math.min(...dates.map((date) => date.getTime())));

export const setItemStatusEffect = Effect.fn("setItemStatusEffect")(function* (
  db: DatabaseExecutor,
  ids: string[],
  event: ItemEvent,
  extra: Partial<Pick<ItemRow, "reason" | "held" | "turnId" | "steered" | "sourceRef">> = {},
) {
  if (!ids.length) return [];
  return yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events[event].to, ...extra })
      .where(
        and(
          inArray(agentWorkItems.id, ids),
          inStates(agentWorkItems.status, inboxItemMachine.from(event)),
        ),
      )
      .returning({ id: agentWorkItems.id }),
  );
});

export function setItemStatus(...args: Parameters<typeof setItemStatusEffect>) {
  return runWorkflow(setItemStatusEffect(...args));
}

export function itemsInSession(
  db: DatabaseExecutor,
  session: { userAgentId: string; key: string },
) {
  const sessions = db
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(
      and(eq(agentSessions.userAgentId, session.userAgentId), eq(agentSessions.key, session.key)),
    );
  return inArray(agentWorkItems.sessionId, sessions);
}

export interface NewWorkItem {
  session: SessionRow;
  parentTurnId?: string;
  followThreadId?: string;
  source: InboxSource;
  sourceRef: InboxSourceRef;
  dedupeKey: string;
  body?: string | null;
  /** When the item becomes claimable. Left out: now, or after the batching window. */
  availableAt?: Date;
  batch?: SubscriptionBatch;
}

/** How subscription events batch: no turn starts before earliestStart, which the rate limit sets. */
export type SubscriptionBatch = {
  earliestStart: Date | null;
  agentHops: number;
  addressed?: boolean;
};

type SubscriptionRef = Extract<InboxSourceRef, { source: "subscription_event" }>;
type EventIds = Pick<SubscriptionRef, "activityIds" | "messageIds" | "more">;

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

const latest = (...dates: Date[]) => new Date(Math.max(...dates.map((date) => date.getTime())));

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

/** Joins only an unclaimed batch for the same subscription and watched thread. */
const mergeSubscriptionEvents = Effect.fn("mergeSubscriptionEvents")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
  ref: SubscriptionRef,
  now: Date,
  goalTurnId: string | null,
  collaborationRootTurnId: string | null,
) {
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
            ref.thread
              ? sql`${agentWorkItems.sourceRef}->'thread'->>'id' = ${ref.thread.id}
              AND ${agentWorkItems.sourceRef}->'thread'->>'sealed' IS NULL`
              : sql`${agentWorkItems.sourceRef}->'thread' IS NULL`,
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

const mergeThreadContext = Effect.fn("mergeThreadContext")(function* (
  db: DatabaseExecutor,
  ref: Extract<InboxSourceRef, { source: "thread_context" }>,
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

const inheritedGoal = Effect.fn("inheritedGoal")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
) {
  const { session, followThreadId, sourceRef: ref } = item;
  if (ref.source === "agent_message") return null;
  const taskUpdate = session.kind === "task" && ref.source === "subscription_event";
  // The peer is evidence, not a new budget for an existing assignment.
  const parentTurnId = taskUpdate ? undefined : item.parentTurnId;
  const follow = taskUpdate || followThreadId;
  if (!parentTurnId && !follow && ref.source !== "epoch") return null;
  const origin = followThreadId
    ? sql`(select id from ${agentSessions}
    where user_agent_id=${session.userAgentId} and organization_id=${session.organizationId}
    and key=${sessionKeys.thread(followThreadId)})`
    : session.id;
  const [parent] = yield* step(() =>
    db
      .select({ id: agentTurns.id, goal: agentTurns.goalTurnId })
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.organizationId, session.organizationId),
          parentTurnId ? eq(agentTurns.id, parentTurnId) : eq(agentTurns.sessionId, origin),
          parentTurnId && ref.source !== "subscription_event"
            ? eq(agentTurns.sessionId, session.id)
            : undefined,
          follow && !parentTurnId
            ? sql`exists (select 1 from ${agentWorkItems} assignment
        where assignment.turn_id=${agentTurns.id} and assignment.source=${taskUpdate ? "record_event" : "owner_message"}
        and assignment.status not in ('dropped','expired','superseded'))`
            : undefined,
        ),
      )
      .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
      .limit(1),
  );
  if (!parent) return parentTurnId ? undefined : null;
  return parent.goal ?? parent.id;
});

export const enqueueEffect = Effect.fn("enqueueEffect")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
  now: Date,
) {
  const ref = item.sourceRef;
  if (ref.source === "thread_context") item = { ...item, parentTurnId: ref.targetTurnId };
  for (;;) {
    const goalTurnId = yield* inheritedGoal(db, item);
    if (goalTurnId === undefined) return;
    const [parent] =
      item.parentTurnId || goalTurnId
        ? yield* step(() =>
            db
              .select({ root: agentTurns.collaborationRootTurnId })
              .from(agentTurns)
              .where(
                and(
                  eq(agentTurns.id, item.parentTurnId ?? goalTurnId!),
                  eq(agentTurns.organizationId, item.session.organizationId),
                  eq(agentTurns.ownerUserId, item.session.ownerUserId),
                ),
              ),
          )
        : [];
    let collaborationRootTurnId = parent?.root ?? null;
    if (!collaborationRootTurnId && ref.source === "owner_message") {
      const [current] = yield* step(() =>
        db
          .select({ root: agentTurns.collaborationRootTurnId })
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.sessionId, item.session.id),
              sql`${agentTurns.collaborationRootTurnId} is not null`,
              sql`(${agentTurns.status} in ('assigned','running','waiting','stopping') or
                exists (select 1 from ${agentTurns} chain
            where chain.id=${agentTurns.collaborationRootTurnId}
              and chain.collaboration_state='active'
              and exists (select 1 from ${agentWorkItems} pending
                where pending.collaboration_root_turn_id=chain.id
                and pending.status in ('pending','submitted','confirmed_unconsumed','uncertain'))))`,
            ),
          )
          .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
          .limit(1),
      );
      collaborationRootTurnId = current?.root ?? null;
    }
    const passive = ref.source === "thread_context";
    if (passive) {
      const merged = yield* mergeThreadContext(db, ref, now);
      if (merged === "duplicate") return;
      if (merged === "retry") continue;
      if (merged) return merged;
    }
    if (ref.source === "subscription_event") {
      const merged = yield* mergeSubscriptionEvents(
        db,
        item,
        ref,
        now,
        goalTurnId,
        collaborationRootTurnId,
      );
      if (merged) return merged;
    }
    const chargeDelivery =
      ref.source !== "owner_message" && ref.source !== "thread_context"
        ? collaborationRootTurnId
        : null;
    let deliveryCharged = false;
    if (chargeDelivery) {
      const [duplicate] = yield* step(() =>
        db
          .select({ id: agentWorkItems.id })
          .from(agentWorkItems)
          .where(
            and(
              eq(agentWorkItems.userAgentId, item.session.userAgentId),
              eq(agentWorkItems.dedupeKey, item.dedupeKey),
            ),
          ),
      );
      if (duplicate) return;
      const [reserved] = yield* step(() =>
        db
          .update(agentTurns)
          .set({
            collaborationDeliveries: sql`case when ${agentTurns.collaborationState}='active'
            then ${agentTurns.collaborationDeliveries}+1 else ${agentTurns.collaborationDeliveries} end`,
          })
          .where(
            and(
              eq(agentTurns.id, chargeDelivery),
              sql`(${agentTurns.collaborationState} is null or
                 (${agentTurns.collaborationState}='active' and ${agentTurns.collaborationDeliveries} < ${collaborationLimits.deliveries}))`,
            ),
          )
          .returning({
            id: agentTurns.id,
            active: sql<boolean>`${agentTurns.collaborationState}='active'`,
          }),
      );
      if (!reserved) return;
      deliveryCharged = reserved.active;
    }
    let availableAt = item.availableAt ?? now;
    let deadlineAt = availableAt;
    if (passive) {
      availableAt = later(now, ownerMessageDebounceMs);
      deadlineAt = later(now, ownerBatchWindowMs);
    } else if (ref.source === "subscription_event")
      ({ availableAt, deadlineAt } = subscriptionTimes(now, now, item.batch, ref));
    const [row] = yield* step(() =>
      db
        .insert(agentWorkItems)
        .values({
          ...agentColumns(item.session),
          sessionId: item.session.id,
          goalTurnId,
          collaborationRootTurnId,
          source: item.source,
          sourceRef: item.sourceRef,
          body: item.body ?? null,
          turnId: passive ? ref.targetTurnId : null,
          lane: triggerRegistry[item.source].lane,
          dedupeKey: item.dedupeKey,
          availableAt,
          deadlineAt,
          agentHops: item.batch?.agentHops ?? 0,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning(),
    );
    if (row) trackWorkAdmitted(db, row, now);
    if (!row && deliveryCharged && chargeDelivery)
      yield* step(() =>
        db
          .update(agentTurns)
          .set({ collaborationDeliveries: sql`${agentTurns.collaborationDeliveries}-1` })
          .where(eq(agentTurns.id, chargeDelivery)),
      );
    if (!row && ref.source === "subscription_event" && ref.thread) {
      const merged = yield* mergeSubscriptionEvents(
        db,
        item,
        ref,
        now,
        goalTurnId,
        collaborationRootTurnId,
      );
      if (merged) return merged;
      const [duplicate] = yield* step(() =>
        db
          .select({ id: agentWorkItems.id })
          .from(agentWorkItems)
          .where(
            and(
              eq(agentWorkItems.userAgentId, item.session.userAgentId),
              eq(agentWorkItems.dedupeKey, item.dedupeKey),
            ),
          ),
      );
      if (!duplicate) continue;
    }
    return row;
  }
});

export function enqueue(...args: Parameters<typeof enqueueEffect>): Promise<ItemRow | undefined> {
  return runWorkflow(enqueueEffect(...args));
}
