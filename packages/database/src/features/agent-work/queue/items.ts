import {
  inboxItemMachine,
  inboxSources,
  subscriptionLimits,
  subscriptionTiming,
  triggerRegistry,
  type InboxSource,
  type InboxSourceRef,
  type InboxStatus,
} from "@substrate/contracts/agent-work";
import { threadContextBatchLimit } from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../core/executor";
import { inStates } from "../machine-sql";
import { agentColumns, type SessionRow } from "./sessions";
import { agentSessions } from "./sessions.schema";
import { agentWorkItems } from "./work-items.schema";
import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm";

export type ItemRow = typeof agentWorkItems.$inferSelect;
export type ItemEvent = keyof typeof inboxItemMachine.events;

export const ownerMessageDebounceMs = 500;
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

export async function setItemStatus(
  db: DatabaseExecutor,
  ids: string[],
  event: ItemEvent,
  extra: Partial<Pick<ItemRow, "reason" | "held" | "turnId" | "steered">> = {},
) {
  if (!ids.length) return [];
  return db
    .update(agentWorkItems)
    .set({ status: inboxItemMachine.events[event].to, ...extra })
    .where(
      and(
        inArray(agentWorkItems.id, ids),
        inStates(agentWorkItems.status, inboxItemMachine.from(event)),
      ),
    )
    .returning({ id: agentWorkItems.id });
}

/** Drops the pending items of one agent session, such as a routine's or a subscription's. */
export async function dropPendingSessionItems(
  db: DatabaseExecutor,
  session: { userAgentId: string; key: string },
  reason: string,
  filter?: SQL,
) {
  const pending = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(
      and(
        eq(agentSessions.userAgentId, session.userAgentId),
        eq(agentSessions.key, session.key),
        filter,
        eq(agentWorkItems.status, "pending"),
      ),
    );
  await setItemStatus(
    db,
    pending.map((item) => item.id),
    "drop",
    { reason },
  );
}

export interface NewWorkItem {
  session: SessionRow;
  source: InboxSource;
  sourceRef: InboxSourceRef;
  dedupeKey: string;
  body?: string | null;
  /** When the item becomes claimable. Left out: now, or after the batching window. */
  availableAt?: Date;
  batch?: SubscriptionBatch;
}

/** How subscription events batch: no turn starts before earliestStart, which the interval sets. */
export type SubscriptionBatch = { earliestStart: Date | null };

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
 * first. The minimum interval since the last turn can delay it further, but never drops events.
 */
function subscriptionTimes(now: Date, firstEventAt: Date, batch: SubscriptionBatch | undefined) {
  const window = later(firstEventAt, subscriptionTiming.batchWindowMs);
  const debounced = earliest(later(now, subscriptionTiming.debounceMs), window);
  const availableAt = batch?.earliestStart ? latest(debounced, batch.earliestStart) : debounced;
  return { availableAt, deadlineAt: latest(window, availableAt) };
}

/** Joins the subscription's pending, unclaimed item, so each subscription waits as one item. */
async function mergeSubscriptionEvents(
  db: DatabaseExecutor,
  item: NewWorkItem,
  ref: SubscriptionRef,
  now: Date,
) {
  const [open] = await db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.sessionId, item.session.id),
        eq(agentWorkItems.source, "subscription_event"),
        eq(agentWorkItems.status, "pending"),
        isNull(agentWorkItems.turnId),
      ),
    )
    .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id))
    .limit(1);
  if (open?.sourceRef.source !== "subscription_event") return undefined;
  const ids = subscriptionEventIds(open.sourceRef, ref);
  const [updated] = await db
    .update(agentWorkItems)
    .set({
      sourceRef: { ...open.sourceRef, ...ids },
      ...subscriptionTimes(now, open.createdAt, item.batch),
    })
    .where(and(eq(agentWorkItems.id, open.id), eq(agentWorkItems.status, "pending")))
    .returning();
  return updated;
}

async function mergeThreadContext(
  db: DatabaseExecutor,
  ref: Extract<InboxSourceRef, { source: "thread_context" }>,
  now: Date,
) {
  const pending = await db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.turnId, ref.targetTurnId),
        eq(agentWorkItems.source, "thread_context"),
        eq(agentWorkItems.status, "pending"),
      ),
    );
  const open = pending.find((row) => {
    const source = row.sourceRef;
    return (
      source.source === "thread_context" &&
      row.availableAt > now &&
      row.deadlineAt > now &&
      source.messageIds.length + ref.messageIds.length <= threadContextBatchLimit
    );
  });
  if (open?.sourceRef.source !== "thread_context") return undefined;
  const messageIds = [...new Set([...open.sourceRef.messageIds, ...ref.messageIds])];
  if (messageIds.length === open.sourceRef.messageIds.length) return open;
  const [updated] = await db
    .update(agentWorkItems)
    .set({
      sourceRef: { ...open.sourceRef, messageIds },
      availableAt: earliest(later(now, ownerMessageDebounceMs), open.deadlineAt),
    })
    .where(and(eq(agentWorkItems.id, open.id), eq(agentWorkItems.status, "pending")))
    .returning();
  return updated;
}

export async function enqueue(db: DatabaseExecutor, item: NewWorkItem, now: Date) {
  const ref = item.sourceRef;
  const passive = ref.source === "thread_context";
  if (passive) {
    const merged = await mergeThreadContext(db, ref, now);
    if (merged) return merged;
  }
  if (ref.source === "subscription_event") {
    const merged = await mergeSubscriptionEvents(db, item, ref, now);
    if (merged) return merged;
  }
  let availableAt = item.availableAt ?? now;
  let deadlineAt = availableAt;
  if (passive) {
    availableAt = later(now, ownerMessageDebounceMs);
    deadlineAt = later(now, ownerBatchWindowMs);
  } else if (ref.source === "subscription_event")
    ({ availableAt, deadlineAt } = subscriptionTimes(now, now, item.batch));
  const debounced = item.source === "owner_message";
  let open: ItemRow[] = [];
  if (debounced) {
    const batch = await db
      .select()
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sessionId, item.session.id),
          eq(agentWorkItems.source, item.source),
          eq(agentWorkItems.status, "pending"),
          isNull(agentWorkItems.turnId),
        ),
      );
    open = batch.filter((row) => row.availableAt > now);
    deadlineAt = open.length
      ? earliest(...open.map((row) => row.deadlineAt))
      : later(now, ownerBatchWindowMs);
    availableAt = earliest(later(now, ownerMessageDebounceMs), deadlineAt);
  }
  const [row] = await db
    .insert(agentWorkItems)
    .values({
      ...agentColumns(item.session),
      sessionId: item.session.id,
      source: item.source,
      sourceRef: item.sourceRef,
      body: item.body ?? null,
      turnId: passive ? ref.targetTurnId : null,
      lane: triggerRegistry[item.source].lane,
      dedupeKey: item.dedupeKey,
      availableAt,
      deadlineAt,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (row && open.length)
    await db
      .update(agentWorkItems)
      .set({ availableAt })
      .where(
        and(
          inArray(
            agentWorkItems.id,
            open.map((entry) => entry.id),
          ),
          eq(agentWorkItems.status, "pending"),
        ),
      );
  return row;
}
