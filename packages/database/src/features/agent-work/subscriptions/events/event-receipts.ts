import { requestFingerprint } from "../../../../core/requests/once";
import type { SubscriptionRow } from "../subscriptions";

/** A merged event needs its own retry key, even after the batch's listed IDs reach their cap. */
export function subscriptionReceipt(
  subscription: SubscriptionRow,
  event: { messageId?: string; activityId?: string; entityId?: string },
) {
  const { activityId, messageId } = event;
  // One discussion message can advance several assigned tasks in separate sessions.
  const taskId = subscription.scope === "responsible" ? event.entityId : undefined;
  const fingerprint = requestFingerprint({
    subscriptionId: subscription.id,
    messageId,
    activityId,
    taskId,
  });
  const id = fingerprint.slice(0, 32);
  const requestId = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
  return {
    organizationId: subscription.organizationId,
    actorEntityId: subscription.agentActorEntityId,
    operation: messageId ? "admit_subscription_message" : "admit_subscription_activity",
    requestId,
    fingerprint,
  };
}
