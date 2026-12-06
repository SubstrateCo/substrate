import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { firstIdAt } from "../../core/ids";
import { notifications } from "./schema";
import { and, eq, exists, inArray, isNotNull, isNull, lt, type SQL } from "drizzle-orm";

/** Deletes at most `limit` notifications that match `where`, and returns how many it deleted. */
async function deleteBatch(db: DatabaseExecutor, where: SQL | undefined, limit: number) {
  const deleted = await db
    .delete(notifications)
    .where(
      inArray(
        notifications.id,
        db.select({ id: notifications.id }).from(notifications).where(where).limit(limit),
      ),
    )
    .returning({ id: notifications.id });
  return deleted.length;
}

export function deleteReadNotifications(db: DatabaseExecutor, createdBefore: Date, limit: number) {
  return deleteBatch(
    db,
    and(isNotNull(notifications.readAt), lt(notifications.createdAt, createdBefore)),
    limit,
  );
}

/**
 * Notification IDs are UUIDv7, so the primary key finds the oldest rows without a time index. Read
 * rows are gone by this age, so the range holds only the unread rows to delete.
 */
export function deleteUnreadNotifications(
  db: DatabaseExecutor,
  createdBefore: Date,
  limit: number,
) {
  return deleteBatch(
    db,
    and(
      lt(notifications.id, firstIdAt(createdBefore)),
      isNull(notifications.readAt),
      lt(notifications.createdAt, createdBefore),
    ),
    limit,
  );
}

/** Soft deletion does not cascade, and no restore exists, so these can never be shown again. */
export function deleteNotificationsOfDeletedEntities(db: DatabaseExecutor, limit: number) {
  return deleteBatch(
    db,
    exists(
      db
        .select({ id: entities.entityId })
        .from(entities)
        .where(
          and(
            eq(entities.organizationId, notifications.organizationId),
            eq(entities.entityId, notifications.entityId),
            isNotNull(entities.deletedAt),
          ),
        ),
    ),
    limit,
  );
}
