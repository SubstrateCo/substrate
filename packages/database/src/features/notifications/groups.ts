import {
  notificationPosition,
  type NotificationGroupFilters,
} from "@substrate/contracts/context/notification-groups";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { entityActivity } from "../activity/schema";
import { visibleConversations } from "../messaging/access";
import { advanceReadPosition } from "../messaging/read-state/read-position";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import type { toFeedItem } from "./feed-item";
import { visibleNotificationRecord } from "./record-target";
import { notifications } from "./schema";
import { sql } from "drizzle-orm";

type NotificationsHint = Extract<RealtimeHint, { domain: "notifications" }>;

type FeedItem = NonNullable<ReturnType<typeof toFeedItem>>;
type Page = { after?: string; limit: number };

/**
 * Notifications addressed to the recipient: mentions, assignments, replies, and messages in
 * direct and group conversations. Replies and messages in a conversation the recipient muted or
 * set to nothing are not; mentions always are. Channel messages and record updates never are.
 */
function directNotification() {
  return sql`(${notifications.kind} IN ('mention', 'assignment')
    OR (${notifications.kind} IN ('reply', 'message')
      AND (${notifications.kind} = 'reply' OR ${messagingConversations.kind} IN ('dm', 'agent_dm', 'group'))
      AND NOT EXISTS (SELECT 1 FROM ${messagingParticipants} muted
        WHERE muted.conversation_id = ${messagingConversations.id}
          AND muted.actor_entity_id = ${notifications.recipientActorEntityId}
          AND muted.left_at IS NULL
          AND (muted.notification_level = 'nothing' OR muted.notifications_muted_until > now()))))`;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function groupKeyCondition(groupKey?: string) {
  if (!groupKey) return undefined;
  if (groupKey.startsWith("entity:")) {
    const id = groupKey.slice("entity:".length);
    return uuidPattern.test(id) ? sql`${notifications.entityId} = ${id}::uuid` : sql`false`;
  }
  if (groupKey.startsWith("thread:")) {
    const id = groupKey.slice("thread:".length);
    return uuidPattern.test(id)
      ? sql`${notifications.entityId} IS NULL AND ${notifications.kind} <> 'reaction'
          AND (${messagingMessages.id} = ${id}::uuid OR ${messagingMessages.threadId} = ${id}::uuid)`
      : sql`false`;
  }
  if (groupKey.startsWith("reaction:")) {
    const id = groupKey.slice("reaction:".length, "reaction:".length + 36);
    const emoji = groupKey.slice("reaction:".length + 37);
    return uuidPattern.test(id)
      ? sql`${notifications.kind} = 'reaction' AND ${notifications.messageId} = ${id}::uuid
          AND ${notifications.reactionEmoji} = ${emoji}`
      : sql`false`;
  }
  return sql`false`;
}

function eligible(
  db: DatabaseExecutor,
  ctx: RepositoryContext,
  scope: SessionIdentity,
  direct = false,
  groupKey?: string,
) {
  const keyFilter = groupKeyCondition(groupKey);
  return sql`
    SELECT ${notifications.id} AS id, ${notifications.createdAt} AS created_at,
      ${notifications.readAt} AS read_at, ${notifications.kind} AS kind,
      ${notifications.eventKey} AS event_key, ${notifications.entityId} AS entity_id,
      coalesce(${notifications.reactionActorEntityId}, ${messagingMessages.authorActorEntityId}) AS message_actor,
      CASE WHEN ${notifications.entityId} IS NOT NULL
        THEN 'entity:' || ${notifications.entityId}::text
        WHEN ${notifications.kind} = 'reaction' THEN 'reaction:' || ${notifications.messageId}::text
          || ':' || ${notifications.reactionEmoji}
        ELSE 'thread:' || coalesce(${messagingMessages.threadId}, ${messagingMessages.id})::text
      END AS group_key
    FROM ${notifications}
    LEFT JOIN ${messagingMessages} ON ${messagingMessages.id} = ${notifications.messageId}
    LEFT JOIN ${messagingConversations} ON ${messagingConversations.id} = ${messagingMessages.conversationId}
    WHERE ${notifications.organizationId} = ${scope.organizationId}
      AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
      ${keyFilter ? sql`AND ${keyFilter}` : sql``}
      AND (
        (${notifications.entityId} IS NOT NULL AND ${visibleNotificationRecord(ctx)})
         OR (${notifications.entityId} IS NULL AND ${messagingConversations.id} IS NOT NULL
           AND ${messagingMessages.deletedAt} IS NULL
          AND ${visibleConversations(db, scope)})
      )
      ${direct ? sql`AND ${directNotification()}` : sql``}`;
}

/** The Inbox groups with an unread direct notification: what Focus counts as messages for you. */
export function directUnreadGroupKeys(ctx: RepositoryContext, scope: SessionIdentity) {
  return sql`
    SELECT DISTINCT group_key AS key FROM (${eligible(ctx.db, ctx, scope, true)}) eligible
    WHERE read_at IS NULL
  `;
}

// Preserve PostgreSQL microseconds, including when several events share a millisecond.
const positionText = sql`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const encode = (row: { id: string; at: string }) => JSON.stringify({ at: row.at, id: row.id });
function boundary(after?: string) {
  if (!after) return sql`true`;
  const { at, id } = notificationPosition(after);
  return sql`(created_at, id) < (${at}::timestamptz, ${id}::uuid)`;
}

function matchingKinds(kinds?: string) {
  return kinds
    ? sql`kind IN (${sql.join(
        kinds.split(",").map((kind) => sql`${kind}`),
        sql`, `,
      )})`
    : sql`true`;
}

export function createNotificationGroups(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  load: (ids: string[]) => Promise<FeedItem[]>,
) {
  const { db } = ctx;
  return {
    /** `direct` keeps only the notifications Focus lists; groups and counts use only those. */
    async groups({
      after,
      limit,
      filter,
      kinds,
      direct = false,
    }: Page & NotificationGroupFilters & { direct?: boolean }) {
      const readCondition = {
        all: sql`true`,
        unread: sql`unread_count > 0`,
        read: sql`unread_count = 0`,
      }[filter];
      const rows = await db.execute<{
        id: string;
        at: string;
        groupKey: string;
        count: number;
        unreadCount: number;
        otherActorCount: number;
        mixedKinds: boolean;
      }>(sql`
        WITH eligible AS (${eligible(db, ctx, scope, direct)}),
        events AS (
          SELECT eligible.*, coalesce(
            message_actor, ${entityActivity.actorEntityId}
          ) AS actor_id
          FROM eligible LEFT JOIN ${entityActivity}
            ON eligible.kind IN ('assignment', 'update', 'access_granted', 'access_changed', 'access_removed')
            AND ${entityActivity.organizationId} = ${scope.organizationId}
            AND ${entityActivity.entityId} = eligible.entity_id
            AND ${entityActivity.id}::text = eligible.event_key
          WHERE ${matchingKinds(kinds)}
        ),
        totals AS (
          SELECT group_key, count(*)::int AS count,
            count(*) FILTER (WHERE read_at IS NULL)::int AS unread_count,
            count(DISTINCT actor_id)::int AS actor_count,
            count(DISTINCT kind) > 1 AS mixed_kinds
          FROM events GROUP BY group_key
        ),
        newest AS (
          SELECT DISTINCT ON (group_key) id, created_at, group_key, actor_id
          FROM events ORDER BY group_key, created_at DESC, id DESC
        )
        SELECT id, ${positionText} AS at, group_key AS "groupKey", count,
          unread_count AS "unreadCount",
          greatest(0, actor_count - CASE WHEN actor_id IS NULL THEN 0 ELSE 1 END)::int AS "otherActorCount",
          mixed_kinds AS "mixedKinds"
        FROM newest JOIN totals USING (group_key)
        WHERE ${boundary(after)} AND ${readCondition}
        ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}
      `);
      const page = rows.slice(0, limit);
      const items = page.length ? await load(page.map((row) => row.id)) : [];
      const byId = new Map(items.map((item) => [item.id, item]));
      return {
        items: page.flatMap((row) => {
          const item = byId.get(row.id);
          return item
            ? [
                {
                  ...item,
                  groupKey: row.groupKey,
                  count: row.count,
                  unreadCount: row.unreadCount,
                  otherActorCount: row.otherActorCount,
                  mixedKinds: row.mixedKinds,
                  newestCursor: encode(row),
                },
              ]
            : [];
        }),
        nextCursor: rows.length > limit ? encode(page.at(-1)!) : null,
      };
    },
    async groupEvents({
      groupKey,
      after,
      limit,
      kinds,
    }: Page & { groupKey: string; kinds?: string }) {
      const rows = await db.execute<{ id: string; at: string }>(sql`
        WITH eligible AS (${eligible(db, ctx, scope, false, groupKey)})
        SELECT id, ${positionText} AS at FROM eligible
        WHERE group_key = ${groupKey} AND ${boundary(after)} AND ${matchingKinds(kinds)}
        ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}
      `);
      const page = rows.slice(0, limit);
      const items = page.length ? await load(page.map((row) => row.id)) : [];
      const positions = new Map(page.map((row) => [row.id, encode(row)]));
      return {
        items: items.map((item) => ({ ...item, eventCursor: positions.get(item.id)! })),
        nextCursor: rows.length > limit ? encode(page.at(-1)!) : null,
      };
    },
    async hasUnread() {
      const [row] = await db.execute<{ unread: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM (${eligible(db, ctx, scope)}) eligible
          WHERE read_at IS NULL) AS unread
      `);
      return row!.unread;
    },
    async markGroupRead({
      groupKey,
      through,
      read = true,
    }: {
      groupKey: string;
      through: string;
      read?: boolean;
    }) {
      const { at, id } = notificationPosition(through);
      const [result] = await db.execute<{
        allowed: boolean;
        changed: boolean;
        conversationId: string | null;
        messageId: string | null;
      }>(sql`
        WITH eligible AS (
          SELECT id, created_at, read_at FROM (${eligible(db, ctx, scope, false, groupKey)}) visible
          WHERE group_key = ${groupKey}
        ), updated AS (
          UPDATE ${notifications} SET read_at = ${read ? sql`now()` : sql`NULL`}
          WHERE ${notifications.id} = ANY(ARRAY(
            SELECT id FROM eligible WHERE ${read ? sql`read_at IS NULL` : sql`read_at IS NOT NULL`}
              AND (created_at, id) <= (${at}::timestamptz, ${id}::uuid)
          )) RETURNING ${notifications.messageId}
        ), newest AS (
          SELECT ${messagingMessages.conversationId} AS conversation_id, ${messagingMessages.id} AS id
          FROM ${messagingMessages}
          WHERE ${messagingMessages.id} IN (SELECT message_id FROM updated)
          ORDER BY ${messagingMessages.createdAt} DESC, ${messagingMessages.id} DESC LIMIT 1
        )
        SELECT EXISTS (SELECT 1 FROM eligible) AS allowed,
          EXISTS (SELECT 1 FROM updated) AS changed,
          (SELECT conversation_id FROM newest) AS "conversationId",
          (SELECT id FROM newest) AS "messageId"
      `);
      if (!result?.allowed) throw new AccessDeniedError();
      if (result.changed) {
        const hint: NotificationsHint = {
          audience: realtimeKeys.user(scope.userId),
          domain: "notifications",
        };
        if (read) hint.scope = "read";
        if (result.conversationId) hint.conversationId = result.conversationId;
        effectsFor(db).hint(hint);
      }
      const threadId =
        read && groupKey.startsWith("thread:") ? groupKey.slice("thread:".length) : null;
      if (!threadId || !result.conversationId || !result.messageId) return;
      const position = await advanceReadPosition(
        db,
        scope,
        ctx.scope.actorEntityId,
        result.conversationId,
        result.messageId,
        { threadId },
      );
      if (position?.moved)
        effectsFor(db).hint({
          audience: realtimeKeys.actor(scope.organizationId, ctx.scope.actorEntityId),
          domain: "messaging",
          scope: "read",
        });
    },
  };
}
