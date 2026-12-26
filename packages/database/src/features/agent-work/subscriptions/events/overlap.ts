import { subscriptionKindOf } from "@substrate/contracts/agent-work";

import type { SubscriptionRow } from "../subscriptions";

export type Watch = Pick<
  SubscriptionRow,
  | "id"
  | "agentActorEntityId"
  | "scope"
  | "scopeThreadId"
  | "mode"
  | "instructions"
  | "destinationConversationId"
  | "destinationThreadId"
>;

type Source = { messageId?: string; activityId?: string };
export type DeliveryDecision =
  | { type: "deliver" }
  | {
      type: "suppress";
      reason: "standing_instruction" | "narrower_watch" | "duplicate_operation";
      winningSubscriptionId: string;
    };

const tier = { standingThread: 0, standingChannel: 1, exact: 2, broad: 3, recordType: 4 };

function priority(watch: Watch) {
  if (watch.scope === "conversation" && subscriptionKindOf(watch) === "standing")
    return watch.scopeThreadId ? tier.standingThread : tier.standingChannel;
  if (watch.scope === "record" || watch.scopeThreadId) return tier.exact;
  return watch.scope === "type" ? tier.recordType : tier.broad;
}

function operationKey(watch: Watch, event: Source) {
  return JSON.stringify([
    watch.scope === "conversation" ? "conversation" : "record",
    watch.agentActorEntityId,
    event.activityId,
    event.messageId,
    watch.instructions,
    watch.destinationConversationId,
    watch.destinationThreadId,
  ]);
}

function suppressionReason(winner: Watch, watch: Watch) {
  if (winner.mode === "standing" && watch.mode !== "standing") return "standing_instruction";
  if (priority(winner) < priority(watch)) return "narrower_watch";
  return "duplicate_operation";
}

function suppressed(winner: Watch, watch: Watch): DeliveryDecision {
  return {
    type: "suppress",
    reason: suppressionReason(winner, watch),
    winningSubscriptionId: winner.id,
  };
}

/** Resolve eligible matches before claiming receipts, including receipts for the losing watches. */
export function resolveOverlaps<S extends Watch, E extends Source>(
  matches: readonly { subscription: S; events: E[] }[],
) {
  const observations = new Map<string, Watch>();
  const operations = new Map<string, Watch>();

  function decide(watch: Watch, event: Source): DeliveryDecision {
    if (watch.scope === "conversation" && event.messageId) {
      // A standing instruction covers observation, but not a different instruction.
      const key = JSON.stringify([watch.agentActorEntityId, event.messageId]);
      const winner = observations.get(key);
      if (!winner) observations.set(key, watch);
      if (watch.mode !== "standing")
        return winner ? suppressed(winner, watch) : { type: "deliver" };
    } else if (watch.mode === "standing" || watch.scope === "responsible")
      return { type: "deliver" };

    const key = operationKey(watch, event);
    const winner = operations.get(key);
    if (winner) return suppressed(winner, watch);
    operations.set(key, watch);
    return { type: "deliver" };
  }

  return matches
    .toSorted(
      ({ subscription: a }, { subscription: b }) =>
        priority(a) - priority(b) || a.id.localeCompare(b.id),
    )
    .map(({ subscription, events }) => ({
      subscription,
      events: events.map((event) => ({ event, decision: decide(subscription, event) })),
    }));
}
