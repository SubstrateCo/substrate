import type { DatabaseExecutor } from "../executor";
import { idempotentRequests } from "./schema";
import { and, lt, not, sql, type SQL } from "drizzle-orm";

/**
 * Deletes ledger rows made before `createdBefore`, except those `keep` matches. A retry after this
 * age runs again. Rows are inserted in time order, so the BRIN index on created_at finds them.
 */
export async function deleteOldRequests(
  db: DatabaseExecutor,
  createdBefore: Date,
  keep: SQL,
  limit: number,
) {
  const key = sql`(${idempotentRequests.organizationId}, ${idempotentRequests.actorEntityId}, ${idempotentRequests.operation}, ${idempotentRequests.requestId})`;
  const old = db
    .select({
      organizationId: idempotentRequests.organizationId,
      actorEntityId: idempotentRequests.actorEntityId,
      operation: idempotentRequests.operation,
      requestId: idempotentRequests.requestId,
    })
    .from(idempotentRequests)
    .where(and(lt(idempotentRequests.createdAt, createdBefore), not(keep)))
    .limit(limit);
  const deleted = await db
    .delete(idempotentRequests)
    .where(sql`${key} IN (${old})`)
    .returning({ requestId: idempotentRequests.requestId });
  return deleted.length;
}
