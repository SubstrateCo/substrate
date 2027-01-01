import { attentionHint, realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { effectsFor } from "../../../../core/effects";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { deleteMessageSubscriptions } from "../../../agent-work/subscriptions/subscriptions";
import { messageEntityReferences } from "../../../context/schema";
import { messageAttachments } from "../../../files/schema";
import { notifications } from "../../../notifications/schema";
import { messagingReactions } from "../../schema";
import { and, eq, inArray, sql } from "drizzle-orm";

/**
 * Removes the mentions of messages whose body changed or went, and returns every record the
 * messages referenced, so the caller can hint their readers. Source and association references
 * stay: they record where work came from.
 */
export async function clearMessageMentions(db: DatabaseExecutor, messageIds: string[]) {
  if (!messageIds.length) return [];
  // One statement: its read sees the references as they were before the delete beside it.
  const removed = db.$with("removed_mentions").as(
    db
      .delete(messageEntityReferences)
      .where(
        and(
          inArray(messageEntityReferences.messageId, messageIds),
          eq(messageEntityReferences.purpose, "mention"),
        ),
      )
      .returning({ entityId: messageEntityReferences.entityId }),
  );
  return db
    .with(removed)
    .select({
      entityId: messageEntityReferences.entityId,
      accessEntityId: entities.accessEntityId,
      entityType: entities.entityType,
    })
    .from(messageEntityReferences)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, messageEntityReferences.organizationId),
        eq(entities.entityId, messageEntityReferences.entityId),
      ),
    )
    .where(inArray(messageEntityReferences.messageId, messageIds));
}

/**
 * Removes what deleted messages no longer need: subscriptions, attachments, reactions and notifications.
 * File cleanup then removes each file that nothing else attaches. Call it in the transaction that
 * deletes the messages.
 */
export async function releaseDeletedMessages(db: DatabaseExecutor, messageIds: string[]) {
  if (!messageIds.length) return;
  await deleteMessageSubscriptions(db, messageIds);
  await db.delete(messageAttachments).where(inArray(messageAttachments.messageId, messageIds));
  await db.delete(messagingReactions).where(inArray(messagingReactions.messageId, messageIds));
  const removed = await db
    .delete(notifications)
    .where(inArray(notifications.messageId, messageIds))
    .returning({
      organizationId: notifications.organizationId,
      recipientActorEntityId: notifications.recipientActorEntityId,
      userId: sql<string | null>`(SELECT ${actors.userId} FROM ${actors}
        WHERE ${actors.organizationId} = ${notifications.organizationId}
          AND ${actors.entityId} = ${notifications.recipientActorEntityId})`,
    });
  for (const notification of removed) {
    effectsFor(db).hint({
      audience: realtimeKeys.actor(
        notification.organizationId,
        notification.recipientActorEntityId,
      ),
      domain: "notifications",
    });
    if (notification.userId)
      effectsFor(db).hint(attentionHint(notification.userId, notification.organizationId));
  }
}
