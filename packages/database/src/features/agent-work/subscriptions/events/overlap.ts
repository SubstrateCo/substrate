import { subscriptionKindOf } from "@substrate/contracts/agent-work";

import type { SubscriptionRow } from "../subscriptions";
import { MutableHashMap, Option } from "effect";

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
  const winners = MutableHashMap.empty<readonly (string | null)[], Watch>();

  function claim(watch: Watch, key: readonly (string | null)[]): DeliveryDecision {
    const winner = MutableHashMap.get(winners, key);
    if (Option.isSome(winner)) return suppressed(winner.value, watch);
    MutableHashMap.set(winners, key, watch);
    return { type: "deliver" };
  }

  function decide(watch: Watch, event: Source): DeliveryDecision {
    if (watch.scope === "conversation" && event.messageId) {
      // A standing instruction covers observation, but not a different instruction.
      const observation = claim(watch, ["observation", watch.agentActorEntityId, event.messageId]);
      if (watch.mode !== "standing") return observation;
    } else if (watch.mode === "standing" || watch.scope === "responsible")
      return { type: "deliver" };

    return claim(watch, [
      watch.scope === "conversation" ? "conversation" : "record",
      watch.agentActorEntityId,
      event.activityId ?? null,
      event.messageId ?? null,
      watch.instructions,
      watch.destinationConversationId,
      watch.destinationThreadId,
    ]);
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
