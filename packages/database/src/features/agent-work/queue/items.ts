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
import { workflow, step } from "../workflow";
import {
  initialItemTiming,
  mergeSubscriptionEventsEffect,
  mergeThreadContextEffect,
  type SubscriptionBatch,
} from "./batching";
import { resolveItemLineageEffect } from "./lineage";
import { agentColumns, type SessionRow } from "./sessions";
import { agentWorkItems } from "./work-items.schema";
import { and, eq, inArray, type SQL } from "drizzle-orm";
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
  target: string[] | SQL | undefined,
  event: ItemEvent,
  extra: Partial<Pick<ItemRow, "reason" | "held" | "turnId" | "steered" | "sourceRef">> = {},
) {
  if (target === undefined) return yield* Effect.die(new Error("Missing work item target"));
  if (Array.isArray(target) && !target.length) return [];
  const where = Array.isArray(target) ? inArray(agentWorkItems.id, target) : target;
  return yield* step(() =>
    db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events[event].to, ...extra })
      .where(and(where, inStates(agentWorkItems.status, inboxItemMachine.from(event))))
      .returning({ id: agentWorkItems.id }),
  );
});

export const setItemStatus = workflow(setItemStatusEffect);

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
  const passive = ref.source === "thread_context";
  if (passive) item = { ...item, parentTurnId: ref.targetTurnId };

  for (;;) {
    const lineage = yield* resolveItemLineageEffect(db, item);
    if (!lineage) return;
    if (passive) {
      const merged = yield* mergeThreadContextEffect(db, ref, now);
      if (merged === "duplicate") return;
      if (merged === "retry") continue;
      if (merged) return merged;
    } else if (ref.source === "subscription_event") {
      const merged = yield* mergeSubscriptionEventsEffect(db, item, ref, now, lineage);
      if (merged) return merged;
    }

    const { collaborationRootTurnId } = lineage;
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
          ...lineage,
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
      const merged = yield* mergeSubscriptionEventsEffect(db, item, ref, now, lineage);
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
