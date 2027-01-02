import type { DatabaseExecutor } from "../../../core/executor";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
import { sql, type SQL } from "drizzle-orm";

/**
 * A viewing lease that a realtime connection keeps alive: the person's timeline of the
 * conversation, or one thread of it when `threadId` names the root.
 */
export interface HeldView {
  actorEntityId: string;
  conversationId: string;
  threadId?: string;
}

/**
 * How long one extension keeps a held lease. The hub extends every 10 s while the connection
 * answered a ping in the last 25 s, so a connection that goes silent leaves its leases at most
 * 25 s + 20 s = 45 s after its last answer: the bound of the 30 s HTTP renewal it replaces.
 */
export const heldViewingSeconds = 20;

/** Updates both position tables, each for its own views only, in one statement. */
function updateHeldViews(views: HeldView[], change: { set: SQL; where: SQL }) {
  const part = (threads: boolean) => {
    const position = threads ? messagingThreadReadPositions : messagingReadPositions;
    const selected = views.filter((view) => !!view.threadId === threads);
    if (!selected.length) return sql`SELECT 1 WHERE false`;
    const rows = sql.join(
      selected.map(
        (view) => sql`(${view.conversationId}::uuid, ${view.actorEntityId}::uuid,
          ${threads ? sql`${view.threadId}::uuid` : sql`NULL`})`,
      ),
      sql`, `,
    );
    return sql`UPDATE ${position} AS p SET ${change.set}
      FROM (VALUES ${rows}) AS v(conversation_id, actor_entity_id, thread_id)
      WHERE p.conversation_id = v.conversation_id AND p.actor_entity_id = v.actor_entity_id
        ${threads ? sql`AND p.thread_id = v.thread_id` : sql``}
        AND ${change.where}
      RETURNING 1`;
  };
  return sql`WITH timeline AS (${part(false)}), thread AS (${part(true)})
    SELECT (SELECT count(*) FROM timeline)::int + (SELECT count(*) FROM thread)::int AS rows`;
}

/**
 * Keeps the held leases that are still live, in one statement for every view the caller holds.
 * Only a read with `viewing` starts a lease, after it checked access; an ended or expired lease
 * stays ended. An extension never shortens a lease.
 */
export async function extendHeldViews(db: DatabaseExecutor, views: HeldView[]) {
  if (!views.length) return 0;
  const until = sql`now() + make_interval(secs => ${heldViewingSeconds})`;
  const [row] = await db.execute<{ rows: number }>(
    updateHeldViews(views, {
      set: sql`viewing_until = ${until}`,
      where: sql`p.viewing_until > now() AND p.viewing_until < ${until}`,
    }),
  );
  return row?.rows ?? 0;
}

/** Ends the held leases at once: a message that arrives later is unread and alerts. */
export async function endHeldViews(db: DatabaseExecutor, views: HeldView[]) {
  if (!views.length) return 0;
  const [row] = await db.execute<{ rows: number }>(
    updateHeldViews(views, {
      set: sql`viewing_until = NULL`,
      where: sql`p.viewing_until IS NOT NULL`,
    }),
  );
  return row?.rows ?? 0;
}
