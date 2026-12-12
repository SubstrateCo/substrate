import type { DatabaseExecutor } from "../../../../core/executor";
import { claimRequest, requestFingerprint } from "../../../../core/requests/once";
import type { SubscriptionRow } from "../subscriptions";

/** A merged event needs its own retry key, even after the batch's listed IDs reach their cap. */
export async function claimSubscriptionEvent(
  db: DatabaseExecutor,
  subscription: SubscriptionRow,
  event: { messageId?: string; activityId?: string; entityId?: string },
) {
  const { activityId, messageId } = event;
  if (!activityId && !messageId) return false;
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
  return !(await claimRequest(
    db,
    {
      organizationId: subscription.organizationId,
      actorEntityId: subscription.agentActorEntityId,
      operation: messageId ? "admit_subscription_message" : "admit_subscription_activity",
      requestId,
    },
    fingerprint,
  ));
}
