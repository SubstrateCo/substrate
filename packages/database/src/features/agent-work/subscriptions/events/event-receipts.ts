import type { DatabaseExecutor } from "../../../../core/executor";
import { claimReceipts, requestFingerprint } from "../../../../core/requests/once";
import type { SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import { sql } from "drizzle-orm";

/** A merged event needs its own retry key, even after the batch's listed IDs reach their cap. */
export function subscriptionReceipt(
  subscription: Pick<SubscriptionRow, "id" | "scope" | "organizationId" | "agentActorEntityId">,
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

/** Claim every receipt, including overlap losers, but guard only fresh deliveries against edits. */
export async function claimSubscriptionEvents(
  db: DatabaseExecutor,
  receipts: ReturnType<typeof subscriptionReceipt>[],
  versions: Map<string, Pick<SubscriptionRow, "id" | "revision">>,
) {
  const current = new Map<string, number>();
  const fresh = await claimReceipts(db, receipts, async (insert, batch) => {
    const candidates = batch.flatMap(({ requestId }) => {
      const version = versions.get(requestId);
      return version ? [{ requestId, ...version }] : [];
    });
    if (!candidates.length) return insert;
    // PostgreSQL rechecks the revision and status if a concurrent edit wins.
    const rows = await db.execute<
      ReturnType<typeof subscriptionReceipt> & { revision: number | null }
    >(sql`
      with claimed as (${insert.getSQL()}),
      candidates as (
        select distinct * from jsonb_to_recordset(${JSON.stringify(candidates)}::jsonb)
          as v("requestId" uuid, id uuid, revision integer)
      ),
      guarded as (
        update ${agentSubscriptions} s set revision = s.revision
        from candidates v join claimed c on c.request_id = v."requestId"
        where s.id = v.id and s.revision = v.revision and s.status = 'active'
        returning s.id, s.revision
      )
      select c.organization_id as "organizationId", c.actor_entity_id as "actorEntityId",
        c.operation, c.request_id as "requestId", c.fingerprint, g.revision from claimed c
      left join candidates v on v."requestId" = c.request_id
      left join guarded g on g.id = v.id
    `);
    for (const { requestId, revision } of rows) {
      const version = versions.get(requestId);
      if (version && revision !== null) current.set(version.id, revision);
    }
    return [...rows];
  });
  return { fresh, current };
}
