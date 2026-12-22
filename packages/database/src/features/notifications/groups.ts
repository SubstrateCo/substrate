import {
  notificationPosition,
  type NotificationGroupFilters,
} from "@substrate/contracts/context/notification-groups";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { effectsFor } from "../../core/effects";
import { disabledEntityTypesQuery } from "../../core/permissions/app-visibility";
import {
  viewerAccessQuery,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { entityActivity } from "../activity/schema";
import { precomputedConversationVisible } from "../messaging/access";
import { advanceReadPosition } from "../messaging/read-state/read-position";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import type { toFeedItem } from "./feed-item";
import { precomputedNotificationRecordVisible } from "./record-target";
import { notifications } from "./schema";
import { sql, type SQLWrapper } from "drizzle-orm";

type NotificationsHint = Extract<RealtimeHint, { domain: "notifications" }>;

type FeedItem = NonNullable<ReturnType<typeof toFeedItem>>;
type Page = { after?: string; limit: number };

/**
 * Notifications addressed to the recipient: mentions, assignments, replies, and messages in
 * direct and group conversations. Replies and messages in a conversation the recipient muted or
 * set to nothing are not; mentions always are. Channel messages and record updates never are.
 */
function directNotification(kindColumn: SQLWrapper = notifications.kind) {
  return sql`(${kindColumn} IN ('mention', 'assignment')
    OR (${kindColumn} IN ('reply', 'message')
      AND (${kindColumn} = 'reply' OR ${messagingConversations.kind} IN ('dm', 'agent_dm', 'group'))
      AND (own_p.conversation_id IS NULL
        OR (coalesce(own_p.notification_level, '') <> 'nothing'
          AND (own_p.notifications_muted_until IS NULL OR own_p.notifications_muted_until <= now())))))`;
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

function notificationAccessCtes(ctx: RepositoryContext, scope: SessionIdentity) {
  return sql`
    viewer_access AS (${viewerAccessQuery(ctx.scope)}),
    disabled_types AS (${disabledEntityTypesQuery(scope.organizationId)})
  `;
}

function precomputedNotificationAccess(scope: SessionIdentity): PrecomputedAccessColumns {
  return {
    organizationId: sql`${scope.organizationId}`,
    permissionActorId: sql`va.permission_actor_id`,
    isMember: sql`va.is_member`,
    isAdmin: sql`va.is_admin`,
    disabledTypesRef: sql`disabled_types`,
  };
}

function eligible(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  {
    direct = false,
    groupKey,
    unreadOnly = false,
    candidateIdsRef,
  }: {
    direct?: boolean;
    groupKey?: string;
    unreadOnly?: boolean;
    candidateIdsRef?: SQLWrapper;
  } = {},
) {
  const keyFilter = groupKeyCondition(groupKey);
  const access = precomputedNotificationAccess(scope);
  const conversationVisible = precomputedConversationVisible({
    ...access,
    userId: scope.userId,
    memberCreatedAt: sql`va.member_created_at`,
    ownParticipant: {
      conversationId: sql`own_p.conversation_id`,
      organizationId: sql`own_p.organization_id`,
      consentedAt: sql`own_p.consented_at`,
    },
    agentActorEntityId: scope.actorEntityId,
  });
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
    FROM viewer_access va
    ${candidateIdsRef ? sql`JOIN ${candidateIdsRef} cid ON true` : sql``}
    JOIN ${notifications} ON ${
      candidateIdsRef ? sql`${notifications.id} = cid.id AND ` : sql``
    }${notifications.organizationId} = ${scope.organizationId}
      AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
      ${unreadOnly ? sql`AND ${notifications.readAt} IS NULL` : sql``}
    LEFT JOIN ${messagingMessages}
      ON ${notifications.entityId} IS NULL AND ${messagingMessages.id} = ${notifications.messageId}
    LEFT JOIN ${messagingConversations} ON ${messagingConversations.id} = ${messagingMessages.conversationId}
    LEFT JOIN ${messagingParticipants} own_p
      ON own_p.conversation_id = ${messagingConversations.id}
      AND own_p.actor_entity_id = va.permission_actor_id
      AND own_p.left_at IS NULL
    WHERE true
      ${keyFilter ? sql`AND ${keyFilter}` : sql``}
      AND (
        (${notifications.entityId} IS NOT NULL AND ${precomputedNotificationRecordVisible(access)})
        OR (${notifications.entityId} IS NULL AND ${messagingConversations.id} IS NOT NULL
          AND ${messagingMessages.deletedAt} IS NULL
          AND ${conversationVisible})
      )
      ${direct ? sql`AND ${directNotification()}` : sql``}`;
}

/**
 * Expands a small seed CTE (`entity_id`, `kind`, `message_id`, `reaction_emoji`,
 * `conversation_id`, `thread_root_id`) into all notification IDs belonging to those groups, using
 * targeted indexes instead of scanning full notification history.
 */
function groupCandidatesCtes(ctx: RepositoryContext, scope: SessionIdentity, seedsRef: SQLWrapper) {
  return sql`
    seed_entities AS MATERIALIZED (
      SELECT DISTINCT entity_id
      FROM ${seedsRef}
      WHERE entity_id IS NOT NULL
    ),
    seed_reactions AS MATERIALIZED (
      SELECT DISTINCT message_id, reaction_emoji
      FROM ${seedsRef}
      WHERE entity_id IS NULL AND kind = 'reaction' AND message_id IS NOT NULL
    ),
    seed_threads AS MATERIALIZED (
      SELECT DISTINCT conversation_id, thread_root_id
      FROM ${seedsRef}
      WHERE entity_id IS NULL AND kind <> 'reaction'
        AND conversation_id IS NOT NULL AND thread_root_id IS NOT NULL
    ),
    candidate_ids AS MATERIALIZED (
      SELECT ${notifications.id} AS id
      FROM seed_entities se
      JOIN ${notifications} ON ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.entityId} = se.entity_id
        AND ${notifications.entityId} IS NOT NULL
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
      UNION
      SELECT ${notifications.id} AS id
      FROM seed_reactions sr
      JOIN ${notifications} ON ${notifications.messageId} = sr.message_id
        AND ${notifications.messageId} IS NOT NULL
        AND ${notifications.reactionEmoji} = sr.reaction_emoji
        AND ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
        AND ${notifications.kind} = 'reaction'
      UNION
      SELECT ${notifications.id} AS id
      FROM seed_threads st
      JOIN ${messagingMessages} tm ON tm.id = st.thread_root_id
      JOIN ${notifications} ON ${notifications.messageId} = tm.id
        AND ${notifications.messageId} IS NOT NULL
        AND ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
        AND ${notifications.entityId} IS NULL
        AND ${notifications.kind} <> 'reaction'
      UNION
      SELECT ${notifications.id} AS id
      FROM seed_threads st
      JOIN ${messagingMessages} tm ON tm.conversation_id = st.conversation_id
        AND tm.thread_id = st.thread_root_id
      JOIN ${notifications} ON ${notifications.messageId} = tm.id
        AND ${notifications.messageId} IS NOT NULL
        AND ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
        AND ${notifications.entityId} IS NULL
        AND ${notifications.kind} <> 'reaction'
    )
  `;
}

/**
 * Seeds only the groups that have at least one unread notification matching the active filters,
 * using the partial `notification_unread_idx` index so `filter = "unread"` never scans read history.
 */
function unreadGroupCandidatesCtes(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  { direct, kinds }: { direct: boolean; kinds?: string },
) {
  return sql`
    unread_seeds AS (
      SELECT ${notifications.entityId} AS entity_id,
        ${notifications.kind} AS kind,
        ${notifications.messageId} AS message_id,
        ${notifications.reactionEmoji} AS reaction_emoji,
        ${messagingMessages.conversationId} AS conversation_id,
        coalesce(${messagingMessages.threadId}, ${messagingMessages.id}) AS thread_root_id
      FROM viewer_access va
      JOIN ${notifications} ON ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
        AND ${notifications.readAt} IS NULL
      LEFT JOIN ${messagingMessages}
        ON ${notifications.entityId} IS NULL AND ${messagingMessages.id} = ${notifications.messageId}
      LEFT JOIN ${messagingConversations}
        ON ${messagingConversations.id} = ${messagingMessages.conversationId}
      LEFT JOIN ${messagingParticipants} own_p
        ON own_p.conversation_id = ${messagingConversations.id}
        AND own_p.actor_entity_id = va.permission_actor_id
        AND own_p.left_at IS NULL
      WHERE ${matchingKinds(kinds, notifications.kind)}
        ${direct ? sql`AND ${directNotification()}` : sql``}
    ),
    ${groupCandidatesCtes(ctx, scope, sql`unread_seeds`)}
  `;
}

/**
 * Seeds the newest `limit + 1` distinct visible groups from a bounded scan of
 * `notification_recipient_idx` for first-page `filter = "all"` reads, avoiding full-history
 * grouping when recent rows already yield a full page.
 */
function recentAllGroupCandidatesCtes(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  {
    direct,
    kinds,
    limit,
    windowLimit,
  }: { direct: boolean; kinds?: string; limit: number; windowLimit: number },
) {
  const access = precomputedNotificationAccess(scope);
  const conversationVisible = precomputedConversationVisible({
    ...access,
    userId: scope.userId,
    memberCreatedAt: sql`va.member_created_at`,
    ownParticipant: {
      conversationId: sql`own_p.conversation_id`,
      organizationId: sql`own_p.organization_id`,
      consentedAt: sql`own_p.consented_at`,
    },
    agentActorEntityId: scope.actorEntityId,
  });
  return sql`
    recent_raw AS (
      SELECT ${notifications.id} AS id, ${notifications.createdAt} AS created_at,
        ${notifications.kind} AS kind, ${notifications.entityId} AS entity_id,
        ${notifications.messageId} AS message_id, ${notifications.reactionEmoji} AS reaction_emoji
      FROM ${notifications}
      WHERE ${notifications.organizationId} = ${scope.organizationId}
        AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
        AND ${matchingKinds(kinds, notifications.kind)}
      ORDER BY ${notifications.createdAt} DESC, ${notifications.id} DESC
      LIMIT ${windowLimit}
    ),
    recent_eligible AS (
      SELECT r.id, r.created_at, r.kind, r.entity_id, r.message_id, r.reaction_emoji,
        ${messagingMessages.conversationId} AS conversation_id,
        coalesce(${messagingMessages.threadId}, ${messagingMessages.id}) AS thread_root_id,
        CASE WHEN r.entity_id IS NOT NULL
          THEN 'entity:' || r.entity_id::text
          WHEN r.kind = 'reaction' THEN 'reaction:' || r.message_id::text || ':' || r.reaction_emoji
          ELSE 'thread:' || coalesce(${messagingMessages.threadId}, ${messagingMessages.id})::text
        END AS group_key
      FROM viewer_access va
      JOIN recent_raw r ON true
      LEFT JOIN ${messagingMessages}
        ON r.entity_id IS NULL AND ${messagingMessages.id} = r.message_id
      LEFT JOIN ${messagingConversations}
        ON ${messagingConversations.id} = ${messagingMessages.conversationId}
      LEFT JOIN ${messagingParticipants} own_p
        ON own_p.conversation_id = ${messagingConversations.id}
        AND own_p.actor_entity_id = va.permission_actor_id
        AND own_p.left_at IS NULL
      WHERE (
        (r.entity_id IS NOT NULL AND (${precomputedNotificationRecordVisible(access, sql`r.kind`, sql`r.entity_id`)}))
        OR (r.entity_id IS NULL AND ${messagingConversations.id} IS NOT NULL
          AND ${messagingMessages.deletedAt} IS NULL
          AND ${conversationVisible})
      )
      ${direct ? sql`AND ${directNotification(sql`r.kind`)}` : sql``}
    ),
    recent_top_groups AS (
      SELECT DISTINCT ON (group_key) entity_id, kind, message_id, reaction_emoji,
        conversation_id, thread_root_id, created_at, id
      FROM recent_eligible
      ORDER BY group_key, created_at DESC, id DESC
    ),
    recent_seeds AS (
      SELECT entity_id, kind, message_id, reaction_emoji, conversation_id, thread_root_id
      FROM recent_top_groups
      ORDER BY created_at DESC, id DESC
      LIMIT ${limit + 1}
    ),
    ${groupCandidatesCtes(ctx, scope, sql`recent_seeds`)}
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

function matchingKinds(kinds?: string, column: SQLWrapper = sql`kind`) {
  return kinds
    ? sql`${column} IN (${sql.join(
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
      type GroupRow = {
        id: string;
        at: string;
        groupKey: string;
        count: number;
        unreadCount: number;
        otherActorCount: number;
        mixedKinds: boolean;
      };
      const groupedBody = (candidateIdsRef?: SQLWrapper) => sql`
        eligible AS (${eligible(ctx, scope, { direct, candidateIdsRef })}),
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
      `;
      let rows: GroupRow[] | undefined;
      if (filter === "all" && !after) {
        const windowLimit = Math.max(64, (limit + 1) * 8);
        const fastRows = await db.execute<
          (GroupRow & { rawCount: number }) | { id: null; rawCount: number }
        >(sql`
          WITH ${notificationAccessCtes(ctx, scope)},
          ${recentAllGroupCandidatesCtes(ctx, scope, { direct, kinds, limit, windowLimit })},
          ${groupedBody(sql`candidate_ids`)},
          final_rows AS (
            SELECT id, ${positionText} AS at, group_key AS "groupKey", count,
              unread_count AS "unreadCount",
              greatest(0, actor_count - CASE WHEN actor_id IS NULL THEN 0 ELSE 1 END)::int AS "otherActorCount",
              mixed_kinds AS "mixedKinds",
              created_at
            FROM newest JOIN totals USING (group_key)
            ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}
          )
          SELECT g.id, g.at, g."groupKey", g.count, g."unreadCount",
            g."otherActorCount", g."mixedKinds",
            (SELECT count(*)::int FROM recent_raw) AS "rawCount"
          FROM (SELECT 1) anchor
          LEFT JOIN final_rows g ON true
          ORDER BY g.created_at DESC NULLS LAST, g.id DESC NULLS LAST
        `);
        const rawCount = fastRows[0]?.rawCount ?? 0;
        const validRows = fastRows.filter(
          (row): row is GroupRow & { rawCount: number } => row.id !== null,
        );
        if (validRows.length >= limit + 1 || rawCount < windowLimit) {
          rows = validRows;
        }
      }
      if (!rows) {
        const unreadPruning = filter === "unread";
        rows = await db.execute<GroupRow>(sql`
          WITH ${notificationAccessCtes(ctx, scope)},
          ${unreadPruning ? sql`${unreadGroupCandidatesCtes(ctx, scope, { direct, kinds })},` : sql``}
          ${groupedBody(unreadPruning ? sql`candidate_ids` : undefined)}
          SELECT id, ${positionText} AS at, group_key AS "groupKey", count,
            unread_count AS "unreadCount",
            greatest(0, actor_count - CASE WHEN actor_id IS NULL THEN 0 ELSE 1 END)::int AS "otherActorCount",
            mixed_kinds AS "mixedKinds"
          FROM newest JOIN totals USING (group_key)
          WHERE ${boundary(after)} AND ${readCondition}
          ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}
        `);
      }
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
        WITH ${notificationAccessCtes(ctx, scope)},
        eligible AS (${eligible(ctx, scope, { groupKey })})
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
        WITH ${notificationAccessCtes(ctx, scope)}
        SELECT EXISTS (${eligible(ctx, scope, { unreadOnly: true })}) AS unread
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
        WITH ${notificationAccessCtes(ctx, scope)},
        eligible AS (
          SELECT id, created_at, read_at FROM (${eligible(ctx, scope, { groupKey })}) visible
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
