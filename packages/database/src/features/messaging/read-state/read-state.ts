import { defaultWorkspaceNotificationPreferences } from "@substrate/contracts/notifications/preferences";
import { attentionHint, realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../core/actors/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError } from "../../../errors";
import { notificationWorkspacePreferences } from "../../notifications/preferences/preferences.schema";
import { notifications } from "../../notifications/schema";
import { denyDeletedConversation, visibleParticipantConversation } from "../access";
import { activeChannel } from "../channel-record";
import { messagingConversations, messagingMessages, messagingParticipants } from "../schema";
import { threadFollowed } from "../threads/following";
import { advanceReadPosition } from "./read-position";
import {
  messagingReadExceptions,
  messagingReadPositions,
  messagingThreadReadPositions,
} from "./read-state.schema";
import {
  and,
  eq,
  gt,
  inArray,
  is,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { PgTransaction, type AnyPgColumn } from "drizzle-orm/pg-core";

type UnreadCount = {
  conversationId: string;
  unreadCount: number;
  mentionCount: number;
  /** Unread messages that earn a number badge; the rest only bold the conversation. */
  badgeCount: number;
  firstUnreadMessageId: string | null;
  unreadReplyThreadIds: string[];
};
type Position = typeof messagingReadPositions | typeof messagingThreadReadPositions;
const before = (position: Position, at: SQL, messageId: string) =>
  sql`(${position.messageCreatedAt}, ${position.messageId}) < (${at}, ${messageId}::uuid)`;

export function readOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  async function unreadConditions(conversationId?: string) {
    const { actor } = await authenticate(db);
    if (scope.actorEntityId) throw new AccessDeniedError();
    const mentions = (mentionedActorIds: AnyPgColumn) =>
      sql`${mentionedActorIds} @> ARRAY[${actor.entityId}::uuid]`;
    const mentionCount = sql<number>`(count(*) FILTER (WHERE ${mentions(messagingMessages.mentionedActorIds)}))::int`;
    const level = sql`coalesce(${messagingParticipants.notificationLevel},
      CASE WHEN ${messagingConversations.kind} = 'channel'
        THEN coalesce((SELECT ${notificationWorkspacePreferences.channels}
          FROM ${notificationWorkspacePreferences}
          WHERE ${notificationWorkspacePreferences.organizationId} = ${scope.organizationId}
            AND ${notificationWorkspacePreferences.userId} = ${scope.userId}),
          ${defaultWorkspaceNotificationPreferences.channels})
        ELSE 'all' END)`;
    const badgeCount = (badged: SQL) =>
      sql<number>`(count(*) FILTER (WHERE ${mentions(messagingMessages.mentionedActorIds)} OR ${badged}))::int`;
    const timelineBadgeCount = badgeCount(sql`${level} = 'all'`);
    const unreadFromOthers = () =>
      and(
        visibleParticipantConversation(db, scope),
        ne(messagingMessages.authorActorEntityId, actor.entityId),
        notInArray(
          messagingMessages.authorActorEntityId,
          db.select({ id: actors.entityId }).from(actors).where(eq(actors.userId, scope.userId)),
        ),
        isNull(messagingMessages.deletedAt),
        conversationId ? eq(messagingConversations.id, conversationId) : activeChannel(),
      );
    const membership = and(
      eq(messagingParticipants.conversationId, messagingConversations.id),
      eq(messagingParticipants.actorEntityId, actor.entityId),
    );
    const timelinePosition = and(
      eq(messagingReadPositions.conversationId, messagingConversations.id),
      eq(messagingReadPositions.actorEntityId, actor.entityId),
    );
    const exceptions = (unread: boolean) =>
      db
        .select({ id: messagingReadExceptions.messageId })
        .from(messagingReadExceptions)
        .where(
          and(
            eq(messagingReadExceptions.actorEntityId, actor.entityId),
            eq(messagingReadExceptions.unread, unread),
          ),
        );
    const unreadAtPosition = (after: SQL) =>
      or(
        inArray(messagingMessages.id, exceptions(true)),
        and(after, notInArray(messagingMessages.id, exceptions(false))),
      );
    // Seek past the cursor as usual. Fetch older moved unreads by ID so a single
    // promotion cannot force a scan of the entire intervening timeline.
    const timelineMessages = sql`LATERAL (
      SELECT m.* FROM ${messagingMessages} m
      WHERE m.conversation_id = ${messagingConversations.id} AND m.thread_id IS NULL
        AND m.deleted_at IS NULL
        AND (m.created_at, m.id) > (coalesce(${messagingReadPositions.messageCreatedAt},
          '-infinity'::timestamptz), ${messagingReadPositions.messageId})
        AND m.id NOT IN (${exceptions(false)})
      UNION ALL
      SELECT m.* FROM ${messagingReadExceptions} e
      CROSS JOIN LATERAL (
        SELECT * FROM ${messagingMessages} WHERE id = e.message_id LIMIT 1
      ) m
      WHERE e.actor_entity_id = ${actor.entityId} AND e.unread
        AND m.conversation_id = ${messagingConversations.id} AND m.thread_id IS NULL
        AND (m.created_at, m.id) <= (${messagingReadPositions.messageCreatedAt},
          ${messagingReadPositions.messageId})
    ) AS messaging_messages`;
    const timeline = and(
      unreadFromOthers(),
      or(isNull(messagingMessages.settledAt), mentions(messagingMessages.mentionedActorIds)),
    );
    const actorThreadReadsQuery = db
      .select({
        threadId: messagingThreadReadPositions.threadId,
        messageCreatedAt: messagingThreadReadPositions.messageCreatedAt,
        messageId: messagingThreadReadPositions.messageId,
      })
      .from(messagingThreadReadPositions)
      .where(
        and(
          eq(messagingThreadReadPositions.actorEntityId, actor.entityId),
          conversationId
            ? eq(messagingThreadReadPositions.conversationId, conversationId)
            : undefined,
        ),
      );
    const unreadRepliesCte = (includeBadge: boolean) => {
      const baseColumns = {
        id: messagingMessages.id,
        conversationId: messagingMessages.conversationId,
        threadId: messagingMessages.threadId,
        createdAt: messagingMessages.createdAt,
        kind: messagingConversations.kind,
        mentioned: sql<boolean>`${mentions(messagingMessages.mentionedActorIds)}`.as("mentioned"),
      };
      const selectColumns = includeBadge
        ? { ...baseColumns, badged: sql<boolean>`${level} <> 'nothing'`.as("badged") }
        : baseColumns;
      const unreadReplySelect = db
        .select(selectColumns)
        .from(messagingConversations)
        .innerJoin(messagingParticipants, membership)
        .innerJoin(
          messagingMessages,
          eq(messagingMessages.conversationId, messagingConversations.id),
        )
        .leftJoin(
          sql`actor_thread_reads`,
          sql`actor_thread_reads.thread_id = ${messagingMessages.threadId}`,
        )
        .where(
          and(
            unreadFromOthers(),
            isNotNull(messagingMessages.threadId),
            unreadAtPosition(sql`(actor_thread_reads.message_created_at IS NULL OR
              (${messagingMessages.createdAt}, ${messagingMessages.id}) >
              (actor_thread_reads.message_created_at, actor_thread_reads.message_id))`),
          ),
        );
      return sql`actor_thread_reads AS MATERIALIZED (${actorThreadReadsQuery}),
        unread_replies AS MATERIALIZED (${unreadReplySelect})`;
    };
    // A scalar lookup with LIMIT lets a sequential scan stop at the unique root for each candidate.
    const replyIncluded = sql`(unread_replies.mentioned OR unread_replies.thread_id IN (
      SELECT candidate.thread_id
      FROM (
        SELECT DISTINCT thread_id, conversation_id, kind
        FROM unread_replies
        WHERE NOT mentioned
      ) candidate
      WHERE (
        SELECT root.settled_at IS NULL FROM ${messagingMessages} root
        WHERE root.id = candidate.thread_id
        LIMIT 1
      )
      AND ${threadFollowed(
        db,
        {
          conversationId: sql`candidate.conversation_id`,
          threadId: sql`candidate.thread_id`,
          kind: sql`candidate.kind`,
        },
        actor.entityId,
      )}
    ))`;
    return {
      timeline,
      timelineMessages,
      mentionCount,
      timelineBadgeCount,
      membership,
      timelinePosition,
      unreadRepliesCte,
      replyIncluded,
    };
  }
  /** Every conversation with unread messages, or only the one named. */
  async function unreadCounts(conversationId?: string): Promise<UnreadCount[]> {
    const conditions = await unreadConditions(conversationId);
    const [timeline, replies] = await Promise.all([
      db
        .select({
          conversationId: messagingConversations.id,
          unreadCount: sql<number>`count(*)::int`,
          mentionCount: conditions.mentionCount,
          badgeCount: conditions.timelineBadgeCount,
          firstUnreadMessageId: sql<string | null>`(array_agg(${messagingMessages.id}
          ORDER BY ${messagingMessages.createdAt}, ${messagingMessages.id}))[1]`,
        })
        .from(messagingConversations)
        .innerJoin(messagingParticipants, conditions.membership)
        .leftJoin(messagingReadPositions, conditions.timelinePosition)
        .innerJoin(conditions.timelineMessages, sql`true`)
        .where(conditions.timeline)
        .groupBy(messagingConversations.id),
      db.execute<{
        conversationId: string;
        unreadCount: number;
        mentionCount: number;
        badgeCount: number;
        unreadReplyThreadIds: string[];
      }>(sql`WITH ${conditions.unreadRepliesCte(true)}
        SELECT
          unread_replies.conversation_id AS "conversationId",
          count(*)::int AS "unreadCount",
          (count(*) FILTER (WHERE unread_replies.mentioned))::int AS "mentionCount",
          (count(*) FILTER (WHERE unread_replies.mentioned OR unread_replies.badged))::int AS "badgeCount",
          array_agg(unread_replies.thread_id::text
            ORDER BY unread_replies.created_at, unread_replies.id) AS "unreadReplyThreadIds"
        FROM unread_replies
        WHERE ${conditions.replyIncluded}
        GROUP BY unread_replies.conversation_id`),
    ]);
    const repliesIn = new Map(replies.map((row) => [row.conversationId, row]));
    const counts = timeline.map((row) => {
      const reply = repliesIn.get(row.conversationId);
      repliesIn.delete(row.conversationId);
      return {
        ...row,
        unreadCount: row.unreadCount + (reply?.unreadCount ?? 0),
        mentionCount: row.mentionCount + (reply?.mentionCount ?? 0),
        badgeCount: row.badgeCount + (reply?.badgeCount ?? 0),
        unreadReplyThreadIds: reply?.unreadReplyThreadIds ?? [],
      };
    });
    for (const reply of repliesIn.values()) counts.push({ ...reply, firstUnreadMessageId: null });
    return counts;
  }
  async function unreadMessageQuery() {
    const conditions = await unreadConditions();
    const timelineIds = db
      .select({ id: sql<string>`${messagingMessages.id}` })
      .from(messagingConversations)
      .innerJoin(messagingParticipants, conditions.membership)
      .leftJoin(messagingReadPositions, conditions.timelinePosition)
      .innerJoin(conditions.timelineMessages, sql`true`)
      .where(conditions.timeline);
    return sql`WITH ${conditions.unreadRepliesCte(false)}
      (${timelineIds})
      UNION ALL
      (SELECT unread_replies.id FROM unread_replies WHERE ${conditions.replyIncluded})`;
  }
  return {
    unreadCounts,
    unreadMessageQuery,
    async unreadMessageIds() {
      const rows = await db.execute<{ id: string }>(await unreadMessageQuery());
      return rows.map((row) => row.id);
    },
    /**
     * Reads the main timeline through a top-level message, or a thread through one of its replies.
     * Name the thread to read a thread through its root, which marks a thread with no replies.
     * `viewing` starts or ends the reader's viewing lease on that timeline or thread. A `renewal`
     * repeats an earlier read of the message, which cleared its notifications.
     */
    async markRead(
      conversationId: string,
      messageId: string,
      options: { threadId?: string; viewing?: boolean; renewal?: boolean } = {},
    ) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      const work = async (tx: DatabaseExecutor) => {
        const { actor } = await authenticate(tx);
        const position = await advanceReadPosition(
          tx,
          scope,
          actor.entityId,
          conversationId,
          messageId,
          options,
        ).catch((error: Error) => denyDeletedConversation(error));
        if (!position) throw new AccessDeniedError();
        const { threadId, moved, readExceptions } = position;
        const at = sql`${position.at}::timestamptz`;
        if (moved || readExceptions)
          effectsFor(tx).hint({
            audience: realtimeKeys.actor(scope.organizationId, actor.entityId),
            domain: "messaging",
            scope: "read",
            conversationId,
          });
        if (options.renewal && !moved) return { read: true, moved, cleared: false };
        const cleared = await tx
          .update(notifications)
          .set({ readAt: sql`now()`, pushDueAt: null })
          .where(
            and(
              eq(notifications.organizationId, scope.organizationId),
              eq(notifications.recipientActorEntityId, actor.entityId),
              isNull(notifications.readAt),
              isNull(notifications.entityId),
              inArray(
                notifications.messageId,
                tx
                  .select({ id: messagingMessages.id })
                  .from(messagingMessages)
                  .where(
                    and(
                      eq(messagingMessages.conversationId, conversationId),
                      threadId
                        ? eq(messagingMessages.threadId, threadId)
                        : isNull(messagingMessages.threadId),
                      sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <= (${at}, ${messageId}::uuid)`,
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: notifications.id });
        if (cleared.length) {
          effectsFor(tx).hint({
            audience: realtimeKeys.user(scope.userId),
            domain: "notifications",
            scope: "read",
            conversationId,
          });
          effectsFor(tx).hint(attentionHint(scope.userId, scope.organizationId));
        }
        return { read: true, moved, cleared: cleared.length > 0 };
      };
      return is(db, PgTransaction) ? work(db) : db.transaction(work);
    },
  };
}

/**
 * Runs in the transaction that sends a message, before its notifications. Readers whose viewing
 * lease covers the message's timeline or thread read it as it arrives, so it never shows as unread
 * for them. An author who views it reads their own message too, so their next read moves nothing.
 * Returns the other readers' actors.
 */
export async function readForViewers(
  db: DatabaseExecutor,
  message: Pick<
    typeof messagingMessages.$inferSelect,
    "id" | "conversationId" | "threadId" | "authorActorEntityId"
  >,
) {
  const at = sql`(SELECT ${messagingMessages.createdAt} FROM ${messagingMessages}
    WHERE ${messagingMessages.id} = ${message.id}::uuid)`;
  const position = message.threadId ? messagingThreadReadPositions : messagingReadPositions;
  const advance = db
    .update(position)
    .set({ messageId: message.id, messageCreatedAt: at })
    .where(
      and(
        message.threadId
          ? eq(messagingThreadReadPositions.threadId, message.threadId)
          : eq(messagingReadPositions.conversationId, message.conversationId),
        gt(position.viewingUntil, sql`now()`),
        before(position, at, message.id),
      ),
    )
    .returning({ actorEntityId: position.actorEntityId });
  const viewers = await db.execute<{ actorEntityId: string }>(sql`
    WITH viewers AS (${advance.getSQL()}), cleared AS (
      DELETE FROM ${messagingReadExceptions} e
      USING viewers v, ${messagingMessages} m
      WHERE NOT e.unread AND e.actor_entity_id = v.actor_entity_id AND e.message_id = m.id
        AND m.conversation_id = ${message.conversationId}::uuid
        AND m.thread_id IS NOT DISTINCT FROM ${message.threadId}::uuid
        AND (m.created_at, m.id) <= (${at}, ${message.id}::uuid)
    )
    SELECT actor_entity_id AS "actorEntityId" FROM viewers
  `);
  return viewers.flatMap(({ actorEntityId }) =>
    actorEntityId === message.authorActorEntityId ? [] : [actorEntityId],
  );
}
