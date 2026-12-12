import type { PushPayload, PushSubscriptionInput } from "@substrate/contracts/notifications/push";

import { actors } from "../../../core/actors/schema";
import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError } from "../../../errors";
import { notifications } from "../schema";
import { loadAgentPushDelivery } from "./agent-pushes";
import { liveSubscriptions, pushLifetimeMs } from "./delivery";
import { agentPushes, pushSubscriptions } from "./push.schema";
import { unreadPushes, visiblePushes } from "./visible";
import { and, eq, sql } from "drizzle-orm";

export const pushAttemptLimit = 5;

/** The account's subscriptions. Each one belongs to the session that saved it. */
export function pushSubscriptionRepository(db: DatabaseExecutor, userId: string) {
  return {
    visible: (ids: string[], webURL: string) => visiblePushes(db, userId, ids, webURL),
    /** Saves the browser's subscription. A browser that changes account moves to the new one. */
    async save(sessionId: string, input: PushSubscriptionInput) {
      const values = {
        userId,
        sessionId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
      };
      const [owned] = await db
        .select({ id: session.id })
        .from(session)
        .where(and(eq(session.id, sessionId), eq(session.userId, userId)));
      if (!owned) throw new AccessDeniedError();
      await db
        .insert(pushSubscriptions)
        .values(values)
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
      return null;
    },
    async remove(endpoint: string) {
      await db
        .delete(pushSubscriptions)
        .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
      return null;
    },
  };
}

/** A notification's push, or a push for an agent item queued in `agent_pushes`. */
export type ClaimedPush =
  | {
      kind: "notification";
      id: string;
      attempt: number;
      organizationId: string;
      userId: string | null;
    }
  | {
      kind: "agent";
      id: string;
      attempt: number;
      organizationId: string;
      userId: string;
      key: string;
    };

/** Claims due pushes for one send attempt. Stale, read and spent rows stop waiting first. */
export async function claimPushes(db: DatabaseExecutor, limit = 30): Promise<ClaimedPush[]> {
  const claimed = await claimNotificationPushes(db, limit);
  if (claimed.length >= limit) return claimed;
  return [...claimed, ...(await claimAgentPushes(db, limit - claimed.length))];
}

async function claimNotificationPushes(db: DatabaseExecutor, limit: number) {
  await db
    .update(notifications)
    .set({ pushDueAt: null })
    .where(
      and(
        sql`${notifications.pushDueAt} IS NOT NULL`,
        sql`(${notifications.readAt} IS NOT NULL
          OR ${notifications.createdAt} < now() - ${`${pushLifetimeMs} milliseconds`}::interval
          OR ${notifications.pushAttempts} >= ${pushAttemptLimit})`,
      ),
    );
  const claimed = await db.execute<Extract<ClaimedPush, { kind: "notification" }>>(sql`
    WITH candidate AS (
      SELECT ${notifications.id} AS id FROM ${notifications}
      WHERE ${notifications.pushDueAt} <= now()
      ORDER BY ${notifications.pushDueAt}
      FOR UPDATE SKIP LOCKED LIMIT ${limit}
    )
    UPDATE ${notifications}
    SET push_attempts = ${notifications.pushAttempts} + 1,
      push_due_at = now() + interval '5 minutes'
    FROM candidate WHERE ${notifications.id} = candidate.id
    RETURNING 'notification' AS kind, ${notifications.id} AS id,
      ${notifications.pushAttempts} AS attempt,
      ${notifications.organizationId} AS "organizationId",
      (SELECT ${actors.userId} FROM ${actors}
        WHERE ${actors.organizationId} = ${notifications.organizationId}
          AND ${actors.entityId} = ${notifications.recipientActorEntityId}) AS "userId"
  `);
  return [...claimed];
}

/** Claims due agent pushes the same way: stale and spent rows stop waiting first. */
async function claimAgentPushes(db: DatabaseExecutor, limit: number) {
  await db
    .update(agentPushes)
    .set({ pushDueAt: null })
    .where(
      and(
        sql`${agentPushes.pushDueAt} IS NOT NULL`,
        sql`(${agentPushes.createdAt} < now() - ${`${pushLifetimeMs} milliseconds`}::interval
          OR ${agentPushes.pushAttempts} >= ${pushAttemptLimit})`,
      ),
    );
  const claimed = await db.execute<Extract<ClaimedPush, { kind: "agent" }>>(sql`
    WITH candidate AS (
      SELECT ${agentPushes.id} AS id FROM ${agentPushes}
      WHERE ${agentPushes.pushDueAt} <= now()
      ORDER BY ${agentPushes.pushDueAt}
      FOR UPDATE SKIP LOCKED LIMIT ${limit}
    )
    UPDATE ${agentPushes}
    SET push_attempts = ${agentPushes.pushAttempts} + 1,
      push_due_at = now() + interval '5 minutes'
    FROM candidate WHERE ${agentPushes.id} = candidate.id
    RETURNING 'agent' AS kind, ${agentPushes.id} AS id, ${agentPushes.pushAttempts} AS attempt,
      ${agentPushes.organizationId} AS "organizationId", ${agentPushes.userId} AS "userId",
      ${agentPushes.key} AS key
  `);
  return [...claimed];
}

export interface PushDelivery {
  payload: PushPayload;
  /** Mentions, replies and assignments are for the recipient alone, so they may wake a device. */
  urgency: "high" | "normal";
  subscriptions: { endpoint: string; p256dh: string; auth: string }[];
}

/** Requeue without consuming an attempt. Anchor the grace period to creation so it cannot repeat. */
export async function deferDesktopMessage(db: DatabaseExecutor, id: string) {
  // The scheduler uses milliseconds. Store the same precision so it never wakes just before due.
  const due = sql`date_trunc('milliseconds', ${notifications.createdAt}) + interval '8 seconds'`;
  const [row] = await db
    .update(notifications)
    .set({ pushDueAt: due, pushAttempts: 0 })
    .where(
      and(
        eq(notifications.id, id),
        eq(notifications.pushAttempts, 1),
        sql`${notifications.readAt} IS NULL AND ${due} > now()`,
      ),
    )
    .returning({ due: notifications.pushDueAt });
  return row?.due?.getTime();
}

/**
 * What to send for a claimed push, read as the recipient sees it now. Null when nothing should be
 * sent: the row is read or gone, its target is no longer readable, or the recipient's settings
 * allow no alert now.
 */
export async function loadPushDelivery(
  db: DatabaseExecutor,
  claimed: ClaimedPush,
  webURL: string,
): Promise<PushDelivery | null> {
  if (claimed.kind === "agent") return loadAgentPushDelivery(db, claimed, webURL);
  const { userId, organizationId } = claimed;
  if (!userId) return null;
  const [payload] = await unreadPushes(db, userId, organizationId, [claimed.id], webURL);
  if (!payload) return null;
  const subscriptions = await liveSubscriptions(db, userId);
  if (!subscriptions.length) return null;
  return {
    payload,
    urgency: payload.kind === "message" ? "normal" : "high",
    subscriptions,
  };
}

/** How long a failed push waits before its next attempt; null after the last attempt. */
export const pushRetryDelayMs = (attempt: number) =>
  attempt < pushAttemptLimit ? 2 ** attempt * 30_000 : null;

/** Ends a claimed attempt. A retry waits longer after each failure, up to the attempt limit. */
export async function finishPush(
  db: DatabaseExecutor,
  claimed: Pick<ClaimedPush, "kind" | "id" | "attempt">,
  retry: boolean,
  now = new Date(),
) {
  const delay = retry ? pushRetryDelayMs(claimed.attempt) : null;
  const pushDueAt = delay === null ? null : new Date(now.getTime() + delay);
  if (claimed.kind === "agent")
    await db
      .update(agentPushes)
      .set({ pushDueAt })
      .where(and(eq(agentPushes.id, claimed.id), eq(agentPushes.pushAttempts, claimed.attempt)));
  else
    await db
      .update(notifications)
      .set({ pushDueAt })
      .where(
        and(eq(notifications.id, claimed.id), eq(notifications.pushAttempts, claimed.attempt)),
      );
}

/** Removes a subscription that its push service reports as gone. */
export async function forgetPushSubscription(db: DatabaseExecutor, endpoint: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}
