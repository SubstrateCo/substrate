import type { DatabaseExecutor } from "../executor";
import { session } from "./schema";
import { and, inArray, lt } from "drizzle-orm";

/**
 * Deletes at most `limit` sessions that expired before `expiredBefore`, and returns how many.
 * Better Auth removes an expired session only when a client presents it, so people who never come
 * back would leave one row per sign-in. Their push subscriptions go with them (foreign key cascade).
 * The outer expiry check keeps a session that was renewed while this statement waited.
 */
export async function deleteExpiredSessions(
  db: DatabaseExecutor,
  expiredBefore: Date,
  limit: number,
) {
  const expired = lt(session.expiresAt, expiredBefore);
  const deleted = await db
    .delete(session)
    .where(
      and(
        inArray(
          session.id,
          db.select({ id: session.id }).from(session).where(expired).limit(limit),
        ),
        expired,
      ),
    )
    .returning({ id: session.id });
  return deleted.length;
}
