import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { pushSubscriptions } from "./push.schema";
import { and, eq, gt, sql } from "drizzle-orm";

/** A push older than this is no longer news, so it is dropped. */
export const pushLifetimeMs = 15 * 60_000;

/** A subscription receives pushes while the session that saved it is live. */
export const liveSession = and(
  eq(session.id, pushSubscriptions.sessionId),
  gt(session.expiresAt, sql`now()`),
);

/** The account's subscriptions that receive pushes now. */
export function liveSubscriptions(db: DatabaseExecutor, userId: string) {
  return db
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(session, liveSession)
    .where(eq(pushSubscriptions.userId, userId));
}
