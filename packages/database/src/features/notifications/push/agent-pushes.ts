import { agentAlertText, noticeURL } from "@substrate/contracts/notifications/notice";

import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { accountNotificationRepository } from "../preferences/preferences";
import { liveSession, liveSubscriptions, pushLifetimeMs } from "./delivery";
import { agentPushes, pushSubscriptions } from "./push.schema";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

/**
 * Queues a push for each new agent item that alerts now, for each of these users with a live
 * subscription. An item older than a push's lifetime is not news, so a new subscription never
 * receives the backlog. Each key is queued once while its row lasts. Returns how many were queued.
 */
export async function queueAgentPushes(db: DatabaseExecutor, userIds: string[]) {
  if (!userIds.length) return 0;
  const subscribed = await db
    .selectDistinct({ userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .innerJoin(session, liveSession)
    .where(inArray(pushSubscriptions.userId, userIds));
  const since = Date.now() - pushLifetimeMs;
  let queued = 0;
  for (const { userId } of subscribed) {
    const rows = (await agentWorkAlerts(db, userId))
      .filter((row) => row.alert && Date.parse(row.createdAt) > since)
      .map((row) => ({
        organizationId: row.organizationId,
        userId,
        key: row.key,
        pushDueAt: sql`now()`,
      }));
    if (!rows.length) continue;
    const inserted = await db
      .insert(agentPushes)
      .values(rows)
      .onConflictDoNothing({ target: [agentPushes.userId, agentPushes.key] })
      .returning({ id: agentPushes.id });
    queued += inserted.length;
  }
  return queued;
}

/**
 * What to send for a claimed agent push, read through the owner's alerts now. Null when the item
 * no longer waits or the owner's settings allow no alert now.
 */
export async function loadAgentPushDelivery(
  db: DatabaseExecutor,
  claimed: { id: string; organizationId: string; userId: string; key: string },
  webURL: string,
) {
  const { organizationId, userId, key } = claimed;
  const row = (await agentWorkAlerts(db, userId)).find(
    (alert) => alert.key === key && alert.organizationId === organizationId,
  );
  if (!row?.alert) return null;
  const subscriptions = await liveSubscriptions(db, userId);
  if (!subscriptions.length) return null;
  const { preview } = await accountNotificationRepository(db, userId).get();
  return {
    payload: {
      id: claimed.id,
      kind: "agent" as const,
      ...agentAlertText(row, preview),
      url: noticeURL({ kind: "feed", organizationId }, webURL),
      tag: key,
    },
    urgency: "high" as const,
    subscriptions,
  };
}

/**
 * Removes sent agent pushes whose item no longer waits. A row stays while its item waits, so a
 * waiting item is never pushed twice. A row that still waits to be sent stays too.
 */
export async function deleteSettledAgentPushes(db: DatabaseExecutor) {
  const candidates = await db
    .select({ id: agentPushes.id, userId: agentPushes.userId })
    .from(agentPushes)
    .where(isNull(agentPushes.pushDueAt));
  let deleted = 0;
  for (const [userId, rows] of Map.groupBy(candidates, (row) => row.userId)) {
    const present = (await agentWorkAlerts(db, userId)).map((row) => row.key);
    const removed = await db
      .delete(agentPushes)
      .where(
        and(
          eq(agentPushes.userId, userId),
          inArray(
            agentPushes.id,
            rows.map((row) => row.id),
          ),
          isNull(agentPushes.pushDueAt),
          present.length ? notInArray(agentPushes.key, present) : undefined,
        ),
      )
      .returning({ id: agentPushes.id });
    deleted += removed.length;
  }
  return deleted;
}
