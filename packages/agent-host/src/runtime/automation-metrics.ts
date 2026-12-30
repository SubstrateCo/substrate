import type { HostTurn } from "@substrate/contracts/agent-work/control";

/** Counts admitted input references, not distinct underlying workspace events. */
export function automationMetrics(turn: HostTurn, now: number) {
  let routineInputs = 0;
  let overdueRoutineInputs = 0;
  let subscriptionInputs = 0;
  let subscriptionEvents = 0;
  let batchedSubscriptionInputs = 0;

  for (const { sourceRef } of turn.items) {
    if (sourceRef.source === "routine") {
      routineInputs++;
      if (now - Date.parse(sourceRef.scheduledAt) >= 15 * 60 * 1000) overdueRoutineInputs++;
    } else if (sourceRef.source === "subscription_event") {
      subscriptionInputs++;
      const references =
        new Set(sourceRef.activityIds).size + new Set(sourceRef.messageIds).size + sourceRef.more;
      subscriptionEvents += references;
      if (references > 1) batchedSubscriptionInputs++;
    }
  }

  return {
    routineInputs,
    overdueRoutineInputs,
    subscriptionInputs,
    subscriptionEvents,
    batchedSubscriptionInputs,
  };
}
