import { entities } from "../../../core/entities/schema";
import type { entityActivity } from "../../activity/schema";
import { externalSubscriptions } from "./subscriptions.schema";
import { getTableName, sql, type SQLWrapper } from "drizzle-orm";

/**
 * Whether an active external subscription may cover the record: its own, its access container's
 * or its type's. It reads `external_subscriptions_scope_entity_idx` and
 * `external_subscriptions_type_idx`, as the agent probe reads the agent indexes.
 */
export function externalRecordSubscribed(record: {
  organizationId: SQLWrapper;
  entityId: SQLWrapper;
  accessEntityId: SQLWrapper;
  entityType: SQLWrapper;
}) {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${externalSubscriptions} xsub
    WHERE xsub.organization_id = ${record.organizationId} AND xsub.status = 'active'
      AND (xsub.scope_entity_id IN (${record.entityId}, ${record.accessEntityId})
        OR (xsub.scope = 'type' AND xsub.entity_types ? ${record.entityType}::text))
  )`;
}

/**
 * A column for the activity insert's RETURNING, beside the agents' `subscribed`: whether an
 * active external subscription may cover the written record. It is read in the insert itself, so
 * a write that no external subscription covers costs no statement.
 */
export function externalSubscriptionColumns(activity: typeof entityActivity) {
  // Drizzle leaves column references unqualified in an insert's RETURNING; see subscriptionColumns.
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
    externalSubscribed: sql<boolean>`EXISTS (
      SELECT 1 FROM ${entities} xse
      WHERE xse.organization_id = ${row("organization_id")} AND xse.entity_id = ${row("entity_id")}
        AND ${externalRecordSubscribed({
          organizationId: sql.raw("xse.organization_id"),
          entityId: sql.raw("xse.entity_id"),
          accessEntityId: sql.raw("xse.access_entity_id"),
          entityType: sql.raw("xse.entity_type"),
        })}
    )`,
  };
}

/** Whether an active external subscription hears the conversation's messages. */
export function externalConversationSubscribed(conversationId: SQLWrapper | string) {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${externalSubscriptions} xsub
    WHERE xsub.scope_conversation_id = ${conversationId} AND xsub.status = 'active'
  )`;
}
