import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { AccessDeniedError, ValidationError } from "../../errors";
import type { Conversation } from "./access";
import { messagingConversations } from "./schema";
import { eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";

/** Channels use the shared title. Other conversations keep their optional group name. */
export function conversationName(
  conversation: Record<
    "kind" | "organizationId" | "channelEntityId" | "name",
    SQLWrapper
  > = messagingConversations,
) {
  return sql<string | null>`CASE WHEN ${conversation.kind} = 'channel'
    THEN (SELECT channel.title FROM ${entities} channel
      WHERE channel.organization_id = ${conversation.organizationId}
        AND channel.entity_id = ${conversation.channelEntityId})
    ELSE ${conversation.name} END`;
}

export function channelArchivedAt(
  id: string | SQLWrapper = messagingConversations.channelEntityId,
): SQL<Date | null> {
  return sql<Date | null>`(SELECT channel.archived_at FROM ${entities} channel
    WHERE channel.entity_id = ${id} AND channel.entity_type = 'channel')`.mapWith(
    entities.archivedAt,
  );
}

export function activeChannel(id: string | SQLWrapper = messagingConversations.channelEntityId) {
  return sql`${channelArchivedAt(id)} IS NULL`;
}

/** Call only after the messaging access boundary has authorized the caller. */
export async function requireActiveChannel(
  db: DatabaseExecutor,
  conversation: Pick<Conversation, "channelEntityId"> & { archivedAt?: Date | null },
) {
  if (!conversation.channelEntityId) return;
  if (conversation.archivedAt !== undefined) {
    if (conversation.archivedAt) throw new ValidationError("Restore the archived channel first.");
    return;
  }
  const [row] = await db
    .select({ archivedAt: entities.archivedAt })
    .from(entities)
    .where(eq(entities.entityId, conversation.channelEntityId));
  if (!row) throw new AccessDeniedError();
  if (row.archivedAt) throw new ValidationError("Restore the archived channel first.");
}
