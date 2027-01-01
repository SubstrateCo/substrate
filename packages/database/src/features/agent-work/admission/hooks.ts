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
  yield* setItemStatusEffect(
    db,
    and(
      eq(agentWorkItems.sessionId, item.sessionId),
      eq(agentWorkItems.source, item.source),
      sql`${agentWorkItems.sourceRef}->>'reason' = 'weekly'`,
      ne(agentWorkItems.id, item.id),
    ),
    "supersede",
  );
});

/** Pre-enqueue lifecycle hooks for triggers that activate collaboration state before insertion. */
export const beforeEnqueueTriggerEffect = Effect.fn("beforeEnqueueTrigger")(function* (
  db: DatabaseExecutor,
  input: AdmissionInput,
  decision: AdmittedDecision,
): Effect.fn.Return<void, WorkFailure> {
  if (
    input.type === "record" ||
    (input.type === "message" && decision.source === "agent_message")
  ) {
    const { delegation } = input.facts;
    if (delegation) yield* step(() => openCollaboration(db, delegation));
  }
});

/** Post-enqueue lifecycle hooks for newly inserted items (thread follows, review superseding). */
export const afterAdmitTriggerEffect = Effect.fn("afterAdmitTrigger")(function* (
  db: DatabaseExecutor,
  trigger: AdmissionTrigger,
  agent: AgentRef,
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
    item.sourceRef.source === "owner_message" &&
    item.sourceRef.reason === "mention"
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
