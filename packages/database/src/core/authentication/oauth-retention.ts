import type { DatabaseExecutor } from "../executor";
import { oauthAccessToken, oauthClientAssertion, oauthRefreshToken } from "./oauth.schema";
import { and, inArray, lt } from "drizzle-orm";

/**
 * Deletes at most `limit` rows of each OAuth token table that expired before `expiredBefore`, and
 * returns how many. Better Auth never deletes them: each refresh-token rotation leaves its old row
 * for replay detection. An expired refresh token takes its access tokens with it (foreign key
 * cascade). Consents do not expire and stay.
 */
export async function deleteExpiredOAuthTokens(
  db: DatabaseExecutor,
  expiredBefore: Date,
  limit: number,
) {
  let deleted = 0;
  for (const table of [oauthRefreshToken, oauthAccessToken, oauthClientAssertion]) {
    const expired = lt(table.expiresAt, expiredBefore);
    const rows = await db
      .delete(table)
      .where(
        and(
          inArray(table.id, db.select({ id: table.id }).from(table).where(expired).limit(limit)),
          expired,
        ),
      )
      .returning({ id: table.id });
    deleted += rows.length;
  }
  return deleted;
}
