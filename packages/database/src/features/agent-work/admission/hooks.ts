import type { DatabaseExecutor } from "../../../core/executor";
import { messagingConnections } from "../../messaging/sharing.schema";
import { setItemStatusEffect, type ItemRow } from "../queue/items";
import type { AgentRef } from "../queue/sessions";
import { agentWorkItems } from "../queue/work-items.schema";
import { ensureThreadFollowEffect } from "../subscriptions/automatic";
import { step, type WorkFailure } from "../workflow";
import type { AdmissionDecision, AdmissionInput, AdmissionTrigger } from "./admission";
import { openCollaboration } from "./collaboration";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

type AdmittedDecision = Extract<AdmissionDecision, { type: "admit" }>;

const supersedeWeeklyReviewsEffect = Effect.fn("supersedeWeeklyReviews")(function* (
  db: DatabaseExecutor,
  item: ItemRow,
) {
  if (item.sourceRef.source !== "subscription_review" || item.sourceRef.reason !== "weekly") return;
  const older = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sessionId, item.sessionId),
          eq(agentWorkItems.source, item.source),
          sql`${agentWorkItems.sourceRef}->>'reason' = 'weekly'`,
          eq(agentWorkItems.status, "pending"),
          ne(agentWorkItems.id, item.id),
        ),
      ),
  );
  yield* setItemStatusEffect(
    db,
    older.map((row) => row.id),
    "supersede",
  );
});

/** Pre-enqueue lifecycle hooks for triggers that activate collaboration state before insertion. */
export const beforeEnqueueTriggerEffect = Effect.fn("beforeEnqueueTrigger")(function* (
  db: DatabaseExecutor,
  input: AdmissionInput,
  decision: AdmittedDecision,
): Effect.fn.Return<void, WorkFailure> {
  if (input.type === "message" && decision.source === "agent_message" && input.facts.delegation) {
    yield* step(() => openCollaboration(db, input.facts.delegation!));
    return;
  }
  if (input.type === "record" && input.facts.delegation) {
    yield* step(() => openCollaboration(db, input.facts.delegation!));
  }
});

/** Post-enqueue lifecycle hooks for newly inserted items (thread follows, review superseding). */
export const afterAdmitTriggerEffect = Effect.fn("afterAdmitTrigger")(function* (
  db: DatabaseExecutor,
  trigger: AdmissionTrigger,
  agent: AgentRef,
  decision: AdmittedDecision,
  item: ItemRow,
  now: Date,
): Effect.fn.Return<void, WorkFailure> {
  const channelMessage =
    trigger.type === "message" &&
    (trigger.conversationKind === "channel" || trigger.conversationKind === "group");
  // Same-org thread follow-ups are routed by addressing + the decision model; only cross-org
  // partner channels still need an automatic thread follow on owner mention because the
  // classifier does not cross organization boundaries.
  if (
    channelMessage &&
    decision.sourceRef.source === "owner_message" &&
    decision.sourceRef.reason === "mention"
  ) {
    const [partnerShare] = yield* step(() =>
      db
        .select({ id: messagingConnections.conversationId })
        .from(messagingConnections)
        .where(
          and(
            eq(messagingConnections.conversationId, trigger.message.conversationId),
            isNull(messagingConnections.disconnectedAt),
          ),
        )
        .limit(1),
    );
    if (partnerShare) {
      yield* ensureThreadFollowEffect(
        db,
        agent,
        trigger.message.conversationId,
        trigger.message.threadId ?? trigger.message.id,
        now,
      );
    }
  }
  yield* supersedeWeeklyReviewsEffect(db, item);
});
