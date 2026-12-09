import type { DatabaseExecutor } from "../../../../core/executor";
import { claimRequest, requestFingerprint } from "../../../../core/requests/once";
import type { SubscriptionRow } from "../subscriptions";

/** A merged event needs its own retry key, even after the batch's listed IDs reach their cap. */
export async function claimSubscriptionMessage(
  db: DatabaseExecutor,
  subscription: SubscriptionRow,
  messageId: string,
) {
  const fingerprint = requestFingerprint({ subscriptionId: subscription.id, messageId });
  const id = fingerprint.slice(0, 32);
  const requestId = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
  return !(await claimRequest(
    db,
    {
      organizationId: subscription.organizationId,
      actorEntityId: subscription.agentActorEntityId,
      operation: "admit_subscription_message",
      requestId,
    },
    fingerprint,
  ));
}
