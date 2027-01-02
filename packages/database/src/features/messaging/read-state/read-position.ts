import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { visibleMessage } from "../access";
import { messagingConversations, messagingMessages } from "../schema";
import {
  messagingReadExceptions,
  messagingReadPositions,
  messagingThreadReadPositions,
} from "./read-state.schema";
import { and, eq, sql } from "drizzle-orm";

/** Authorize and advance either position in one statement, including valid no-op reads. */
export async function advanceReadPosition(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  actorEntityId: string,
  conversationId: string,
  messageId: string,
  options: { threadId?: string; viewing?: boolean; renewal?: boolean },
) {
  const thread = sql`coalesce(${messagingMessages.threadId},
    CASE WHEN ${messagingMessages.id}::text = ${options.threadId ?? null}
      THEN ${messagingMessages.id} END)`;
  const visible = db
    .select({
      id: messagingMessages.id,
      sourceThread: sql`${messagingMessages.threadId}`.as("source_thread"),
      at: sql`${messagingMessages.createdAt}`.as("at"),
      threadId: sql`${thread}`.as("thread_id"),
    })
    .from(messagingMessages)
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingMessages.conversationId),
    )
    .where(
      and(
        visibleMessage(db, scope, conversationId, messageId),
        options.threadId ? sql`(${thread})::text = ${options.threadId}` : undefined,
      ),
    );
  // A move computes read exceptions after updating the message. Order explicit reads
  // against that update and recheck the original placement if the move wins.
  const authorized = options.renewal
    ? visible
    : sql`UPDATE ${messagingMessages} m SET edited_at = m.edited_at
        FROM (${visible}) v
        WHERE m.id = v.id AND m.conversation_id = ${conversationId}::uuid
          AND m.thread_id IS NOT DISTINCT FROM v.source_thread
        RETURNING v.id, v.at, v.thread_id`;
  const upsert = (threadPosition: boolean) => {
    const position = threadPosition ? messagingThreadReadPositions : messagingReadPositions;
    const key = threadPosition ? sql`thread_id` : sql`conversation_id`;
    const targetKey = threadPosition
      ? messagingThreadReadPositions.threadId
      : messagingReadPositions.conversationId;
    const forward = sql`(${position.messageCreatedAt}, ${position.messageId}) <
      (excluded.message_created_at, excluded.message_id)`;
    const viewing = options.viewing ? sql`now() + interval '45 seconds'` : sql`NULL::timestamptz`;
    return sql`INSERT INTO ${position}
      (conversation_id, organization_id, actor_entity_id, message_id, message_created_at,
        viewing_until ${threadPosition ? sql`, thread_id` : sql``})
      SELECT ${conversationId}::uuid, ${scope.organizationId}, ${actorEntityId}::uuid,
        id, at, ${viewing} ${threadPosition ? sql`, thread_id` : sql``}
      FROM authorized WHERE thread_id IS ${threadPosition ? sql`NOT NULL` : sql`NULL`}
      ON CONFLICT (${key}, actor_entity_id) DO UPDATE SET
        message_id = CASE WHEN ${forward} THEN excluded.message_id ELSE ${position.messageId} END,
        message_created_at = CASE WHEN ${forward} THEN excluded.message_created_at
          ELSE ${position.messageCreatedAt} END
        ${options.viewing === undefined ? sql`` : sql`, viewing_until = excluded.viewing_until`}
      ${options.viewing === undefined ? sql`WHERE ${forward}` : sql``}
      RETURNING (SELECT prior.message_id FROM ${position} prior
        WHERE prior.${key} = ${targetKey} AND prior.actor_entity_id = ${actorEntityId}::uuid)
        IS DISTINCT FROM ${position.messageId} AS moved`;
  };
  const [position] = await db.execute<{
    at: string;
    threadId: string | null;
    moved: boolean;
    readExceptions: boolean;
  }>(sql`WITH authorized AS (${authorized}),
      timeline AS (${upsert(false)}),
      thread AS (${upsert(true)}),
      cleared AS (
        DELETE FROM ${messagingReadExceptions} e
        USING authorized a, ${messagingMessages} m
        WHERE e.actor_entity_id = ${actorEntityId}::uuid AND e.message_id = m.id
          AND m.conversation_id = ${conversationId}::uuid
          AND m.thread_id IS NOT DISTINCT FROM a.thread_id
          AND (m.created_at, m.id) <= (a.at, a.id)
          ${
            options.renewal
              ? sql`AND (EXISTS (SELECT 1 FROM timeline WHERE moved)
            OR EXISTS (SELECT 1 FROM thread WHERE moved))`
              : sql``
          }
        RETURNING e.unread
      )
    SELECT authorized.at::text AS at, authorized.thread_id AS "threadId",
      EXISTS (SELECT 1 FROM cleared WHERE unread) AS "readExceptions",
      coalesce(timeline.moved, thread.moved, false) AS moved
    FROM authorized LEFT JOIN timeline ON true LEFT JOIN thread ON true`);
  return position;
}
