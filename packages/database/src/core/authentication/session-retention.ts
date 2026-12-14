import type { DatabaseExecutor } from "../executor";
import { session } from "./schema";
import { and, inArray, lt } from "drizzle-orm";

/**
 * Deletes at most `limit` sessions expired before `expiredBefore`; returns the count.
 * Better Auth removes expired sessions only when presented, so abandoned rows need pruning.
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
