import {
  agentAlertText,
  alertText,
  noticeTarget,
  noticeURL,
} from "@substrate/contracts/notifications/notice";
import type { TrackedPush } from "@substrate/contracts/notifications/push";

import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError } from "../../../errors";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { accountNotificationRepository } from "../preferences/preferences";
import { notifications } from "../schema";
import { createFeedService } from "../service";
import { agentPushes } from "./push.schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

export async function unreadPushes(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
  ids: string[],
  webURL: string,
): Promise<TrackedPush[]> {
  const items = await createFeedService(db, { userId, organizationId })
    .list(undefined, { ids, limit: ids.length, unread: true })
    .catch((error) => {
      if (error instanceof AccessDeniedError) return [];
      throw error;
    });
  if (!items.some((item) => item.alert)) return [];
  const { preview } = await accountNotificationRepository(db, userId).get();
  return items.flatMap((item) => {
    if (!item.alert) return [];
    const row = { ...item, sourceName: item.source.name, sourceKind: item.source.kind };
    const target = noticeTarget(row, organizationId);
    if (!target) return [];
    return [
      {
        id: row.id,
        kind: row.kind,
        ...alertText(row, preview),
        url: noticeURL(target, webURL),
        tag: row.conversationId ? `conversation:${row.conversationId}` : `entity:${row.entityId}`,
      },
    ];
  });
}

/** Resolve only this account's displayed IDs, across workspaces, through current access checks. */
export async function visiblePushes(
  db: DatabaseExecutor,
  userId: string,
  ids: string[],
  webURL: string,
) {
  const rows = await db
    .select({ id: notifications.id, organizationId: notifications.organizationId })
    .from(notifications)
    .innerJoin(
      actors,
      and(
        eq(actors.entityId, notifications.recipientActorEntityId),
        eq(actors.organizationId, notifications.organizationId),
      ),
    )
    .where(
      and(eq(actors.userId, userId), inArray(notifications.id, ids), isNull(notifications.readAt)),
    );
  const result: TrackedPush[] = [];
  for (const [org, group] of Map.groupBy(rows, (row) => row.organizationId)) {
    result.push(
      ...(await unreadPushes(
        db,
        userId,
        org,
        group.map((row) => row.id),
        webURL,
      )),
    );
  }
  if (rows.length === ids.length) return result;
  const agents = await db
    .select({
      id: agentPushes.id,
      key: agentPushes.key,
      organizationId: agentPushes.organizationId,
    })
    .from(agentPushes)
    .where(and(eq(agentPushes.userId, userId), inArray(agentPushes.id, ids)));
  if (!agents.length) return result;
  const alerts = await agentWorkAlerts(db, userId);
  const { preview } = await accountNotificationRepository(db, userId).get();
  for (const { id, key, organizationId } of agents) {
    const alert = alerts.find((row) => row.key === key && row.organizationId === organizationId);
    if (alert?.alert)
      result.push({
        id,
        kind: "agent",
        tag: key,
        ...agentAlertText(alert, preview),
        url: noticeURL({ kind: "feed", organizationId }, webURL),
      });
  }
  return result;
}
