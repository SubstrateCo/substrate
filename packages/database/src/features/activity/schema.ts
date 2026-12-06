import type { ActivityAction, ActivityField } from "@substrate/contracts/activity";

import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { entityType } from "../../core/entities/type";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { messagingMessages } from "../messaging/schema";
import { sql } from "drizzle-orm";
import { foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** The history of every record type: one row for each change an actor made. */
export const entityActivity = pgTable(
  "entity_activity",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull(),
    entityType: entityType("entity_type").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    action: text("action").$type<ActivityAction>().notNull(),
    changedFields: jsonb("changed_fields").$type<ActivityField[]>().default([]).notNull(),
    relatedEntityId: uuid("related_entity_id"),
    /** The message the event is about, such as the discussion a person linked. */
    conversationId: uuid("conversation_id"),
    messageId: uuid("message_id"),
    /** The write request that made the change. */
    requestId: uuid("request_id"),
    /** Values before and after the change, for audited records such as tables. */
    changes: jsonb("changes").$type<{ before: unknown; after: unknown }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "entity_activity_entity_fk",
      columns: [t.organizationId, t.entityId, t.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      name: "entity_activity_actor_fk",
      columns: [t.organizationId, t.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    foreignKey({
      name: "entity_activity_related_fk",
      columns: [t.organizationId, t.relatedEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }),
    foreignKey({
      name: "entity_activity_message_fk",
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    index("entity_activity_page_idx").on(t.organizationId, t.entityId, t.createdAt, t.id),
    // Deleting a conversation clears these references to its messages, one message at a time.
    index("entity_activity_message_idx")
      .on(t.conversationId, t.messageId)
      .where(sql`${t.messageId} IS NOT NULL`),
    // Deleting an entity checks this reference to it.
    index("entity_activity_related_idx")
      .on(t.organizationId, t.relatedEntityId)
      .where(sql`${t.relatedEntityId} IS NOT NULL`),
    // A table write's retry reads the rows its request changed.
    index("entity_activity_request_idx")
      .on(t.organizationId, t.entityId, t.requestId)
      .where(sql`${t.requestId} IS NOT NULL`),
  ],
);
