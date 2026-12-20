import { pictureObjectKey } from "@substrate/contracts/files/pictures";
import { realtimeKeys, type RealtimeAudience } from "@substrate/contracts/realtime";

import { entities } from "../../core/entities/schema";
import { humanAdminActors } from "../../core/organizations/roles";
import type { RepositoryContext } from "../../core/repository-context";
import { storageCandidates } from "../../core/storage/schema";
import { retireDeletedObjectDefinitions } from "../agent-work/subscriptions/object-binding-retirement";
import { entityAttachments } from "../files/schema";
import {
  clearMessageMentions,
  releaseDeletedMessages,
} from "../messaging/messages/editing/message-release";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { projects } from "../projects/schema";
import { readerHints, referenceChangeHints } from "../realtime/routing";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

/**
 * Releases what tombstoned records no longer need. Nothing restores a deleted record, so its
 * attachments, its discussion's message content and its project icon go, as a deleted message's
 * content does. The records, their links, their activity and their discussion conversations stay,
 * so backlinks and provenance still resolve. Call it in the transaction that tombstones them.
 */
export async function releaseDeletedRecords(ctx: RepositoryContext, entityIds: string[]) {
  if (!entityIds.length) return;
  const { db } = ctx;
  const { organizationId } = ctx.scope;
  await retireDeletedObjectDefinitions(db, organizationId, entityIds);
  await db
    .delete(entityAttachments)
    .where(
      and(
        eq(entityAttachments.organizationId, organizationId),
        inArray(entityAttachments.entityId, entityIds),
      ),
    );

  const messages = await db
    .update(messagingMessages)
    .set({ body: "", deletedAt: new Date() })
    .where(
      and(
        isNull(messagingMessages.deletedAt),
        inArray(
          messagingMessages.conversationId,
          db
            .select({ id: messagingConversations.id })
            .from(messagingConversations)
            .where(
              and(
                eq(messagingConversations.organizationId, organizationId),
                inArray(messagingConversations.subjectEntityId, entityIds),
              ),
            ),
        ),
      ),
    )
    .returning({ id: messagingMessages.id, conversationId: messagingMessages.conversationId });
  if (messages.length) {
    const messageIds = messages.map((message) => message.id);
    const referenced = await clearMessageMentions(db, messageIds);
    await releaseDeletedMessages(db, messageIds);
    for (const conversationId of new Set(messages.map((message) => message.conversationId)))
      ctx.effects.hint({
        audience: realtimeKeys.conversation(conversationId),
        domain: "messaging",
      });
    for (const hint of referenceChangeHints(organizationId, referenced)) ctx.effects.hint(hint);
  }

  const icons = await db
    .select({ entityId: projects.entityId })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        inArray(projects.entityId, entityIds),
        isNotNull(projects.image),
      ),
    );
  if (icons.length)
    await db
      .insert(storageCandidates)
      .values(icons.map((icon) => ({ objectKey: pictureObjectKey("project-icon", icon.entityId) })))
      .onConflictDoNothing();
}

/** Tombstones an access container and every live record in it, then releases them. */
export async function deleteContainerRecords(ctx: RepositoryContext, containerId: string) {
  const deleted = await ctx.db
    .update(entities)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.accessEntityId, containerId),
        isNull(entities.deletedAt),
      ),
    )
    .returning({ entityId: entities.entityId });
  await releaseDeletedRecords(
    ctx,
    deleted.map((row) => row.entityId),
  );
}

/**
 * Deletes a container for its owner. Its readers lose it and the admins' resource list drops it.
 * Call after claiming structural ownership, in that transaction.
 */
export async function deleteOwnedContainer(ctx: RepositoryContext, containerId: string) {
  const { organizationId } = ctx.scope;
  const access = (audience: Readonly<RealtimeAudience>) => ({
    audience,
    domain: "access" as const,
  });
  // Read the readers now: once the container is deleted, it has none.
  ctx.effects.replay([
    ...(await readerHints(ctx.db, organizationId, containerId, access)),
    ...(await humanAdminActors(ctx.db, [organizationId])).map((admin) =>
      access(realtimeKeys.actor(organizationId, admin.actorId)),
    ),
  ]);
  await deleteContainerRecords(ctx, containerId);
}
