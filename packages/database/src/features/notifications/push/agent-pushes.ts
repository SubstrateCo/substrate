import { agentAlertText, noticeURL } from "@substrate/contracts/notifications/notice";

import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { accountNotificationRepository } from "../preferences/preferences";
import { agentPushCleanupKeys } from "./agent-push-cleanup-keys";
import { liveSession, liveSubscriptions, pushLifetimeMs } from "./delivery";
import { agentPushes, pushSubscriptions } from "./push.schema";
import { and, asc, desc, gt, inArray, isNull, lte, sql } from "drizzle-orm";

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
  const [last] = await db
    .select({ id: agentPushes.id })
    .from(agentPushes)
    .where(isNull(agentPushes.pushDueAt))
    .orderBy(desc(agentPushes.id))
    .limit(1);
  if (!last) return 0;
  let deleted = 0;
  let after: string | undefined;
  for (;;) {
    const candidates = await db
      .select({ id: agentPushes.id, userId: agentPushes.userId, key: agentPushes.key })
      .from(agentPushes)
      .where(
        and(
          isNull(agentPushes.pushDueAt),
          after ? gt(agentPushes.id, after) : undefined,
          lte(agentPushes.id, last.id),
        ),
      )
      .orderBy(asc(agentPushes.id))
      .limit(100);
    if (!candidates.length) break;
    after = candidates[candidates.length - 1]!.id;
    const present = await agentPushCleanupKeys(db, candidates);
    const waiting = new Map(
      [...Map.groupBy(present, (row) => row.userId)].map(([userId, rows]) => [
        userId,
        new Set(rows.map((row) => row.key)),
      ]),
    );
    const settled = candidates.filter((row) => !waiting.get(row.userId)?.has(row.key));
    if (!settled.length) continue;
    const removed = await db
      .delete(agentPushes)
      .where(
        and(
          inArray(
            agentPushes.id,
            settled.map((row) => row.id),
          ),
          isNull(agentPushes.pushDueAt),
        ),
      )
      .returning({ id: agentPushes.id });
    deleted += removed.length;
  }
  return deleted;
}
