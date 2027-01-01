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
      leaseUntil: string;
      id: string;
      attempt: number;
      organizationId: string;
      userId: string | null;
    }
  | {
      kind: "agent";
      leaseUntil: string;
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

function claimRows(table: typeof notifications | typeof agentPushes, limit: number) {
  const stale = sql`(${table.createdAt} < now() - ${`${pushLifetimeMs} milliseconds`}::interval
    OR ${table.pushAttempts} >= ${pushAttemptLimit}
    ${table === notifications ? sql`OR ${notifications.readAt} IS NOT NULL` : sql``})`;
  // Inspect only the front of the queue for cleanup. Stale rows must not consume send slots.
  return sql`
    WITH front AS (
      SELECT ${table.id} AS id FROM ${table}
      WHERE ${table.pushDueAt} <= now()
      ORDER BY ${table.pushDueAt}
      LIMIT ${limit}
    ), expired AS (
      SELECT ${table.id} AS id FROM ${table}
      WHERE ${table.id} IN (SELECT id FROM front) AND ${table.pushDueAt} <= now() AND ${stale}
      FOR UPDATE SKIP LOCKED
    ), retired AS (
      UPDATE ${table} SET push_due_at = NULL FROM expired WHERE ${table.id} = expired.id
    ), candidate AS (
      SELECT ${table.id} AS id FROM ${table}
      WHERE ${table.pushDueAt} <= now() AND NOT ${stale}
      ORDER BY ${table.pushDueAt}
      FOR UPDATE SKIP LOCKED LIMIT ${limit}
    )
    UPDATE ${table}
    SET push_attempts = ${table.pushAttempts} + 1,
      push_due_at = now() + interval '5 minutes'
    FROM candidate WHERE ${table.id} = candidate.id`;
}

async function claimNotificationPushes(db: DatabaseExecutor, limit: number) {
  const claimed = await db.execute<Extract<ClaimedPush, { kind: "notification" }>>(sql`
    ${claimRows(notifications, limit)}
    RETURNING 'notification' AS kind, ${notifications.id} AS id,
      ${notifications.pushDueAt}::text AS "leaseUntil",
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
  const claimed = await db.execute<Extract<ClaimedPush, { kind: "agent" }>>(sql`
    ${claimRows(agentPushes, limit)}
    RETURNING 'agent' AS kind, ${agentPushes.id} AS id, ${agentPushes.pushAttempts} AS attempt,
      ${agentPushes.pushDueAt}::text AS "leaseUntil",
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
export async function deferDesktopMessage(db: DatabaseExecutor, claimed: ClaimedPush) {
  // The scheduler uses milliseconds. Store the same precision so it never wakes just before due.
  const due = sql`date_trunc('milliseconds', ${notifications.createdAt}) + interval '8 seconds'`;
  const [row] = await db
    .update(notifications)
    .set({ pushDueAt: due, pushAttempts: 0 })
    .where(
      and(
        eq(notifications.id, claimed.id),
        eq(notifications.pushAttempts, 1),
        sql`${notifications.pushDueAt} = ${claimed.leaseUntil}::timestamptz`,
        sql`${notifications.pushDueAt} > now()`,
        sql`${notifications.readAt} IS NULL AND ${due} > now()`,
      ),
    )
    .returning({ due: notifications.pushDueAt });
  return row?.due?.getTime();
}

/** A send still belongs to this worker only while its exact claim remains live. */
export async function isPushClaimCurrent(db: DatabaseExecutor, claimed: ClaimedPush) {
  const table = claimed.kind === "agent" ? agentPushes : notifications;
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(
      and(
        eq(table.id, claimed.id),
        eq(table.pushAttempts, claimed.attempt),
        sql`${table.pushDueAt} = ${claimed.leaseUntil}::timestamptz`,
        sql`${table.pushDueAt} > now()`,
      ),
    );
  return !!row;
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
  if (claimed.kind === "agent") {
    const delivery = await loadAgentPushDelivery(db, claimed, webURL);
    return delivery && (await isPushClaimCurrent(db, claimed)) ? delivery : null;
  }
  const { userId, organizationId } = claimed;
  if (!userId) return null;
  const [payload] = await unreadPushes(db, userId, organizationId, [claimed.id], webURL);
  if (!payload) return null;
  const subscriptions = await liveSubscriptions(db, userId);
  if (!subscriptions.length || !(await isPushClaimCurrent(db, claimed))) return null;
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
  claimed: ClaimedPush,
  retry: boolean,
  now = new Date(),
) {
  const delay = retry ? pushRetryDelayMs(claimed.attempt) : null;
  const pushDueAt = delay === null ? null : new Date(now.getTime() + delay);
  const table = claimed.kind === "agent" ? agentPushes : notifications;
  const [finished] = await db
    .update(table)
    .set({ pushDueAt })
    .where(
      and(
        eq(table.id, claimed.id),
        eq(table.pushAttempts, claimed.attempt),
        // Desktop deferral reuses attempt one. Match the original PostgreSQL precision.
        sql`${table.pushDueAt} = ${claimed.leaseUntil}::timestamptz`,
      ),
    )
    .returning({ due: table.pushDueAt });
  return finished?.due?.getTime();
}

/** Removes a subscription that its push service reports as gone. */
export async function forgetPushSubscription(db: DatabaseExecutor, endpoint: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}
