import { actors } from "../../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { visibleConversations } from "../../access";
import {
  messagingReadExceptions,
  messagingReadPositions,
  messagingThreadReadPositions,
} from "../../read-state/read-state.schema";
import { messagingConversations, messagingMessages } from "../../schema";
import { sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Run after reparenting, while the old thread positions still exist. Whole threads keep
 * their cursor by root ID, even when its conversation ID has already cascaded. */
export async function preserveMovedReads(
  db: DatabaseExecutor,
  source: string,
  destination: string,
  initialThreads: ReadonlyMap<string, string | null>,
  currentThreads: ReadonlyMap<string, string | null>,
) {
  const changed = new Map<string, string | null>();
  const transferredRoots: string[] = [];
  const transferredReplies: string[] = [];
  for (const [id, thread] of initialThreads) {
    if (thread !== currentThreads.get(id)) changed.set(id, thread);
    else if (source !== destination) {
      if (thread === null) {
        transferredRoots.push(id);
        changed.set(id, null);
      } else transferredReplies.push(id);
    }
  }
  const reader = alias(actors, "move_reader");
  const visible = visibleConversations(db, {
    organizationId: reader.organizationId,
    userId: reader.userId,
  });
  const conversations = [...new Set([source, destination])];
  const readable = sql`(SELECT count(*) FROM ${messagingConversations}
    WHERE ${messagingConversations.id} = ANY(${sql.param(conversations)}::uuid[])
      AND ${visible}) = ${conversations.length}`;
  // A thread's cursor follows its root, but the source pane no longer shows it.
  if (transferredRoots.length)
    await db.execute(sql`
      UPDATE ${messagingThreadReadPositions} SET viewing_until = NULL
      WHERE thread_id = ANY(${sql.param(transferredRoots)}::uuid[])
        AND conversation_id = ${destination} AND viewing_until IS NOT NULL
    `);
  // Unchanged replies only need an access check for existing exceptions.
  const prune = transferredReplies.length
    ? sql`
    OR (e.message_id = ANY(${sql.param(transferredReplies)}::uuid[])
      AND NOT EXISTS (SELECT 1 FROM ${actors} move_reader
        WHERE move_reader.entity_id = e.actor_entity_id
          AND move_reader.user_id IS NOT NULL AND ${readable}))
  `
    : sql``;
  // With neither a cursor nor an exception the message stays unread. Only consider
  // readers with state on one of the affected timelines or threads.
  await db.execute(sql`
    WITH moved AS (
      SELECT m.id, m.created_at, m.author_actor_entity_id, m.thread_id, prior.old_thread
      FROM unnest(${sql.param([...changed.keys()])}::uuid[],
                  ${sql.param([...changed.values()])}::uuid[]) prior(id, old_thread)
      JOIN ${messagingMessages} m USING (id)
      WHERE m.deleted_at IS NULL
    ), positions AS (
      SELECT actor_entity_id, conversation_id, NULL::uuid AS thread_id, message_created_at, message_id,
        viewing_until
      FROM ${messagingReadPositions}
      WHERE conversation_id = ANY(${sql.param(conversations)}::uuid[])
      UNION ALL
      SELECT actor_entity_id, NULL, thread_id, message_created_at, message_id, viewing_until
      FROM ${messagingThreadReadPositions}
      WHERE thread_id IN (SELECT old_thread FROM moved UNION SELECT thread_id FROM moved)
    ), readers AS MATERIALIZED (
      SELECT move_reader.entity_id AS actor_entity_id, move_reader.organization_id
      FROM ${actors} move_reader
      WHERE move_reader.user_id IS NOT NULL
        AND move_reader.entity_id IN (
          SELECT actor_entity_id FROM positions
          UNION SELECT actor_entity_id FROM ${messagingReadExceptions}
            WHERE message_id IN (SELECT id FROM moved)
        )
        AND ${readable}
    ), exceptions AS (
      SELECT r.*, m.id AS message_id, state.unread
      FROM moved m CROSS JOIN readers r
      LEFT JOIN ${messagingReadExceptions} e
        ON e.message_id = m.id AND e.actor_entity_id = r.actor_entity_id
      LEFT JOIN positions src ON src.actor_entity_id = r.actor_entity_id
        AND (src.thread_id = m.old_thread OR
          (m.old_thread IS NULL AND src.conversation_id = ${source}::uuid))
      LEFT JOIN positions dst ON dst.actor_entity_id = r.actor_entity_id
        AND (dst.thread_id = m.thread_id OR
          (m.thread_id IS NULL AND dst.conversation_id = ${destination}::uuid))
      CROSS JOIN LATERAL (SELECT coalesce(e.unread,
        (m.created_at, m.id) > (src.message_created_at, src.message_id), true) AS unread) state
      WHERE m.author_actor_entity_id <> r.actor_entity_id
        AND (
          state.unread <> coalesce((m.created_at, m.id) > (dst.message_created_at, dst.message_id), true)
          -- A new arrival advances a live viewer past unseen moved messages.
          OR (state.unread AND dst.viewing_until > now())
        )
    ), removed AS (
      DELETE FROM ${messagingReadExceptions} e
      WHERE (e.message_id = ANY(${sql.param([...changed.keys()])}::uuid[])
        AND NOT EXISTS (SELECT 1 FROM exceptions x
          WHERE x.message_id = e.message_id AND x.actor_entity_id = e.actor_entity_id))
        ${prune}
    )
    INSERT INTO ${messagingReadExceptions} (actor_entity_id, organization_id, message_id, unread)
    SELECT actor_entity_id, organization_id, message_id, unread FROM exceptions
    ON CONFLICT DO NOTHING
  `);
}
