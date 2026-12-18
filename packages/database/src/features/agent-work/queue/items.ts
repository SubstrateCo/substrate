import {
  inboxItemMachine,
  inboxSources,
  triggerRegistry,
  type InboxSource,
  type InboxSourceRef,
  type InboxStatus,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { refundDelivery, reserveDelivery } from "../admission/collaboration-budget";
import { trackWorkAdmitted } from "../analytics";
import { inStates } from "../machine-sql";
import { runWorkflow, step } from "../workflow";
import {
  coalescePendingItemEffect,
  initialItemTiming,
  mergeSubscriptionEventsEffect,
  type SubscriptionBatch,
} from "./batching";
import { resolveItemLineageEffect } from "./lineage";
import { agentColumns, type SessionRow } from "./sessions";
import { agentWorkItems } from "./work-items.schema";
import { and, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";

export type ItemRow = typeof agentWorkItems.$inferSelect;
export type ItemEvent = keyof typeof inboxItemMachine.events;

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

export const enqueueEffect = Effect.fn("enqueueEffect")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
  now: Date,
) {
  const ref = item.sourceRef;
  if (ref.source === "thread_context") item = { ...item, parentTurnId: ref.targetTurnId };
  const passive = ref.source === "thread_context";

  for (;;) {
    const lineage = yield* resolveItemLineageEffect(db, item);
    if (!lineage) return;
    const { goalTurnId, collaborationRootTurnId } = lineage;

    const coalesced = yield* coalescePendingItemEffect(
      db,
      item,
      now,
      goalTurnId,
      collaborationRootTurnId,
    );
    if (coalesced.kind === "duplicate") return;
    if (coalesced.kind === "retry") continue;
    if (coalesced.kind === "merged") return coalesced.item;

    const delivery =
      collaborationRootTurnId && !passive && ref.source !== "owner_message"
        ? yield* step(() => reserveDelivery(db, collaborationRootTurnId, ref.source))
        : "free";
    if (delivery === "refused") return;

    const { availableAt, deadlineAt } = initialItemTiming(item, now);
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
    if (row) {
      trackWorkAdmitted(db, row, now);
      return row;
    }
    if (delivery === "charged" && collaborationRootTurnId)
      yield* step(() => refundDelivery(db, collaborationRootTurnId));

    // A concurrent thread-scoped subscription insert may have won the unique pending-thread slot.
    if (ref.source === "subscription_event" && ref.thread) {
      const merged = yield* mergeSubscriptionEventsEffect(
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
    return;
  }
});
