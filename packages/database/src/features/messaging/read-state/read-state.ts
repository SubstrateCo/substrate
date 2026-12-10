import { defaultWorkspaceNotificationPreferences } from "@substrate/contracts/notifications/preferences";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../core/actors/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError } from "../../../errors";
import { notificationWorkspacePreferences } from "../../notifications/preferences/preferences.schema";
import { notifications } from "../../notifications/schema";
import { denyDeletedConversation, liveApprovedParticipant, visibleConversations } from "../access";
import { activeChannel } from "../channel-record";
import { messagingConversations, messagingMessages, messagingParticipants } from "../schema";
import { threadFollowed } from "../threads/following";
import { advanceReadPosition } from "./read-position";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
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
    const mention = `@[person:${actor.entityId.toLowerCase()}]`;
    const mentions = (body: AnyPgColumn) => sql`strpos(lower(${body}), ${mention}) > 0`;
    const mentionCount = sql<number>`(count(*) FILTER (WHERE ${mentions(messagingMessages.body)}))::int`;
    // The reader's level, resolved as alerts resolve it: their own, else the workspace level for
    // channels, else all.
    const level = sql`coalesce(${messagingParticipants.notificationLevel},
      CASE WHEN ${messagingConversations.kind} = 'channel'
        THEN coalesce((SELECT ${notificationWorkspacePreferences.channels}
          FROM ${notificationWorkspacePreferences}
          WHERE ${notificationWorkspacePreferences.organizationId} = ${scope.organizationId}
            AND ${notificationWorkspacePreferences.userId} = ${scope.userId}),
          ${defaultWorkspaceNotificationPreferences.channels})
        ELSE 'all' END)`;
    // Unread messages that earn a number badge: mentions, plus timeline messages at level all,
    // plus followed thread replies unless the level is nothing. Other unread messages only bold
    // the conversation.
    const badgeCount = (badged: SQL) =>
      sql<number>`(count(*) FILTER (WHERE ${mentions(messagingMessages.body)} OR ${badged}))::int`;
    const timelineBadgeCount = badgeCount(sql`${level} = 'all'`);
    const replyBadgeCount = badgeCount(sql`${level} <> 'nothing'`);
    const unreadFromOthers = () =>
      and(
        liveApprovedParticipant(db),
        visibleConversations(db, scope),
        isNull(messagingConversations.subjectEntityId),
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
    const timeline = and(
      unreadFromOthers(),
      isNull(messagingMessages.threadId),
      sql`${messagingMessages.createdAt} >= coalesce((SELECT bound.message_created_at
              FROM ${messagingReadPositions} bound
              WHERE bound.conversation_id = ${messagingConversations.id}
                AND bound.actor_entity_id = ${actor.entityId}), '-infinity'::timestamptz)`,
      sql`(${messagingReadPositions.messageCreatedAt} IS NULL OR
            (${messagingMessages.createdAt}, ${messagingMessages.id}) >
            (${messagingReadPositions.messageCreatedAt}, ${messagingReadPositions.messageId}))`,
    );
    const replyPosition = and(
      eq(messagingThreadReadPositions.threadId, messagingMessages.threadId),
      eq(messagingThreadReadPositions.actorEntityId, actor.entityId),
    );
    const unreadReply = () =>
      and(
        unreadFromOthers(),
        isNotNull(messagingMessages.threadId),
        sql`(${messagingThreadReadPositions.messageCreatedAt} IS NULL OR
            (${messagingMessages.createdAt}, ${messagingMessages.id}) >
            (${messagingThreadReadPositions.messageCreatedAt}, ${messagingThreadReadPositions.messageId}))`,
      );
    // Check each thread with unread replies once. An uncorrelated set is read once and hashed;
    // a check correlated with the reply would scan its thread again for every unread reply.
    const candidates = db
      .selectDistinct({
        threadId: messagingMessages.threadId,
        conversationId: messagingMessages.conversationId,
        kind: messagingConversations.kind,
      })
      .from(messagingConversations)
      .innerJoin(messagingParticipants, membership)
      .innerJoin(messagingMessages, eq(messagingMessages.conversationId, messagingConversations.id))
      .leftJoin(messagingThreadReadPositions, replyPosition)
      .where(unreadReply())
      .as("candidate");
    const followedThreads = db
      .select({ threadId: candidates.threadId })
      .from(candidates)
      .where(
        threadFollowed(
          db,
          {
            conversationId: candidates.conversationId,
            threadId: candidates.threadId,
            kind: candidates.kind,
          },
          actor.entityId,
        ),
      );
    // A reply that mentions the reader counts even in a thread they unfollowed.
    const followed = or(
      mentions(messagingMessages.body),
      inArray(messagingMessages.threadId, followedThreads),
    );
    const replies = and(unreadReply(), followed);
    return {
      timeline,
      replies,
      mentionCount,
      timelineBadgeCount,
      replyBadgeCount,
      membership,
      timelinePosition,
      replyPosition,
    };
  }
  async function unreadRows(conversationId?: string) {
    const conditions = await unreadConditions(conversationId);
    const timeline = await db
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
      .innerJoin(messagingMessages, eq(messagingMessages.conversationId, messagingConversations.id))
      .leftJoin(messagingReadPositions, conditions.timelinePosition)
      .where(conditions.timeline)
      .groupBy(messagingConversations.id);
    const replies = await db
      .select({
        conversationId: messagingConversations.id,
        unreadCount: sql<number>`count(*)::int`,
        mentionCount: conditions.mentionCount,
        badgeCount: conditions.replyBadgeCount,
        unreadReplyThreadIds: sql<string[]>`array_agg(${messagingMessages.threadId}::text
          ORDER BY ${messagingMessages.createdAt}, ${messagingMessages.id})`,
      })
      .from(messagingConversations)
      .innerJoin(messagingParticipants, conditions.membership)
      .innerJoin(messagingMessages, eq(messagingMessages.conversationId, messagingConversations.id))
      .leftJoin(messagingThreadReadPositions, conditions.replyPosition)
      .where(conditions.replies)
      .groupBy(messagingConversations.id);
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
    const selectIds = () =>
      db
        .select({ id: messagingMessages.id })
        .from(messagingConversations)
        .innerJoin(messagingParticipants, conditions.membership)
        .innerJoin(
          messagingMessages,
          eq(messagingMessages.conversationId, messagingConversations.id),
        );
    // Timeline messages and thread replies are disjoint. IDs need neither the
    // counts/ordered aggregates nor the duplicate removal of a plain UNION.
    return selectIds()
      .leftJoin(messagingReadPositions, conditions.timelinePosition)
      .where(conditions.timeline)
      .unionAll(
        selectIds()
          .leftJoin(messagingThreadReadPositions, conditions.replyPosition)
          .where(conditions.replies),
      )
      .getSQL();
  }
  return {
    /** Every conversation with unread messages, or only the one named. */
    async unreadCounts(conversationId?: string): Promise<UnreadCount[]> {
      return unreadRows(conversationId);
    },
    // Composable IDs for callers that count or deduplicate without loading the backlog.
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
        const { threadId, moved } = position;
        const at = sql`${position.at}::timestamptz`;
        if (moved)
          effectsFor(tx).hint({
            audience: realtimeKeys.actor(scope.organizationId, actor.entityId),
            domain: "messaging",
            scope: "read",
            conversationId,
          });
        // A message that arrives later moves the position, or is read under the lease with its
        // notification. Nothing at or before the position became unread since the first read.
        if (options.renewal && !moved) return { read: true, moved, cleared: false };
        // Keep a later statement snapshot: the position upsert can wait for a sender
        // whose notification must be visible here, even when the position did not move.
        const cleared = await tx
          .update(notifications)
          .set({ readAt: sql`now()` })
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
        if (cleared.length)
          effectsFor(tx).hint({
            audience: realtimeKeys.user(scope.userId),
            domain: "notifications",
          });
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
  const viewers = await (message.threadId
    ? db
        .update(messagingThreadReadPositions)
        .set({ messageId: message.id, messageCreatedAt: at })
        .where(
          and(
            eq(messagingThreadReadPositions.threadId, message.threadId),
            gt(messagingThreadReadPositions.viewingUntil, sql`now()`),
            before(messagingThreadReadPositions, at, message.id),
          ),
        )
        .returning({ actorEntityId: messagingThreadReadPositions.actorEntityId })
    : db
        .update(messagingReadPositions)
        .set({ messageId: message.id, messageCreatedAt: at })
        .where(
          and(
            eq(messagingReadPositions.conversationId, message.conversationId),
            gt(messagingReadPositions.viewingUntil, sql`now()`),
            before(messagingReadPositions, at, message.id),
          ),
        )
        .returning({ actorEntityId: messagingReadPositions.actorEntityId }));
  // The author is never notified of their own message.
  return viewers.flatMap(({ actorEntityId }) =>
    actorEntityId === message.authorActorEntityId ? [] : [actorEntityId],
  );
}
