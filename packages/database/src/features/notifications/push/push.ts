import { alertText, noticeTarget, noticeURL } from "@substrate/contracts/notifications/notice";
import type { PushPayload, PushSubscriptionInput } from "@substrate/contracts/notifications/push";

import { actors } from "../../../core/actors/schema";
import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError } from "../../../errors";
import { accountNotificationRepository } from "../preferences/preferences";
import { notifications } from "../schema";
import { createFeedService } from "../service";
import { pushSubscriptions } from "./push.schema";
import { and, eq, gt, sql } from "drizzle-orm";

/** A push older than this is no longer news, so it is dropped. */
const pushLifetimeMs = 15 * 60_000;
export const pushAttemptLimit = 5;

/** The account's subscriptions. Each one belongs to the session that saved it. */
export function pushSubscriptionRepository(db: DatabaseExecutor, userId: string) {
  return {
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

export type ClaimedPush = {
  id: string;
  attempt: number;
  organizationId: string;
  userId: string | null;
};

/** Claims due pushes for one send attempt. Stale, read and spent rows stop waiting first. */
export async function claimPushes(db: DatabaseExecutor, limit = 30): Promise<ClaimedPush[]> {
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
  const claimed = await db.execute<ClaimedPush>(sql`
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
    RETURNING ${notifications.id} AS id, ${notifications.pushAttempts} AS attempt,
      ${notifications.organizationId} AS "organizationId",
      (SELECT ${actors.userId} FROM ${actors}
        WHERE ${actors.organizationId} = ${notifications.organizationId}
          AND ${actors.entityId} = ${notifications.recipientActorEntityId}) AS "userId"
  `);
  return [...claimed];
}

export interface PushDelivery {
  payload: PushPayload;
  /** Mentions, replies and assignments are for the recipient alone, so they may wake a device. */
  urgency: "high" | "normal";
  subscriptions: { endpoint: string; p256dh: string; auth: string }[];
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
  const { userId, organizationId } = claimed;
  if (!userId) return null;
  let item;
  try {
    [item] = await createFeedService(db, { userId, organizationId }).list(undefined, {
      ids: [claimed.id],
      limit: 1,
      unread: true,
    });
  } catch (error) {
    if (error instanceof AccessDeniedError) return null;
    throw error;
  }
  if (!item?.alert) return null;
  const row = { ...item, sourceName: item.source.name };
  const target = noticeTarget(row, organizationId);
  if (!target) return null;
  const subscriptions = await db
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(session, eq(session.id, pushSubscriptions.sessionId))
    .where(and(eq(pushSubscriptions.userId, userId), gt(session.expiresAt, sql`now()`)));
  if (!subscriptions.length) return null;
  const { preview } = await accountNotificationRepository(db, userId).get();
  return {
    payload: {
      ...alertText(row, 1, preview),
      url: noticeURL(target, webURL),
      tag: row.conversationId ? `conversation:${row.conversationId}` : `entity:${row.entityId}`,
    },
    urgency: row.kind === "message" ? "normal" : "high",
    subscriptions,
  };
}

/** Ends a claimed attempt. A retry waits longer after each failure, up to the attempt limit. */
export async function finishPush(
  db: DatabaseExecutor,
  claimed: Pick<ClaimedPush, "id" | "attempt">,
  retry: boolean,
) {
  await db
    .update(notifications)
    .set({
      pushDueAt:
        retry && claimed.attempt < pushAttemptLimit
          ? new Date(Date.now() + 2 ** claimed.attempt * 30_000)
          : null,
    })
    .where(and(eq(notifications.id, claimed.id), eq(notifications.pushAttempts, claimed.attempt)));
}

/** Removes a subscription that its push service reports as gone. */
export async function forgetPushSubscription(db: DatabaseExecutor, endpoint: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}
