import type { SubscriptionRow } from "../subscriptions";

export type Watch = Pick<
  SubscriptionRow,
  | "id"
  | "agentActorEntityId"
  | "scope"
  | "scopeThreadId"
  | "standing"
  | "instructions"
  | "destinationConversationId"
  | "destinationThreadId"
>;

function priority(watch: Watch) {
  if (watch.scope === "conversation" && watch.standing) return watch.scopeThreadId ? -2 : -1;
  if (watch.scope === "record" || watch.scopeThreadId) return 0;
  return watch.scope === "type" ? 2 : 1;
}

/** Resolve eligible matches before claiming receipts, including receipts for the losing watches. */
export function resolveOverlaps<
  S extends Watch,
  E extends { messageId?: string; activityId?: string },
>(matches: readonly { subscription: S; events: E[] }[]) {
  const observations = new Set<string>();
  const operations = new Set<string>();
  return matches
    .toSorted(
      ({ subscription: a }, { subscription: b }) =>
        priority(a) - priority(b) || a.id.localeCompare(b.id),
    )
    .map(({ subscription, events }) => {
      const overlaps = (event: E) => {
        const { agentActorEntityId, scope, standing } = subscription;
        if (scope === "conversation" && event.messageId) {
          // A standing instruction covers observation, but not a different instruction.
          const key = JSON.stringify([agentActorEntityId, event.messageId]);
          if (!standing && observations.has(key)) return true;
          observations.add(key);
          if (!standing) return false;
        } else if (standing || scope === "responsible") return false;

        const key = JSON.stringify([
          scope === "conversation" ? "conversation" : "record",
          agentActorEntityId,
          event.activityId,
          event.messageId,
          subscription.instructions,
          subscription.destinationConversationId,
          subscription.destinationThreadId,
        ]);
        if (operations.has(key)) return true;
        operations.add(key);
        return false;
      };
      return { subscription, events: events.map((event) => ({ event, overlap: overlaps(event) })) };
    });
}
