import type { ExternalEventSubscriptions } from "@substrate/contracts/external-assistants";

import { eventSubscriptionCopy } from "./connection-copy";

/**
 * The read-only Instant replies row. `renewsBefore` is the time the text ends with: the soonest a
 * live subscription ends unless the assistant renews it.
 */
export type EventSubscriptionSummary = {
  subscribed: boolean;
  text: string;
  renewsBefore: string | null;
};

export function eventSubscriptionSummary(
  subscriptions: ExternalEventSubscriptions,
): EventSubscriptionSummary {
  if (!subscriptions.active)
    return { subscribed: false, text: eventSubscriptionCopy.none, renewsBefore: null };
  return {
    subscribed: true,
    text: eventSubscriptionCopy.active,
    renewsBefore: subscriptions.refreshBefore,
  };
}
