import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { messagingMessages } from "../messaging/schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const notifications = pgTable(
  "notifications",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    recipientActorEntityId: uuid("recipient_actor_entity_id").notNull(),
    kind: text("kind").$type<NotificationKind>().notNull(),
    eventKey: text("event_key").notNull(),
    entityId: uuid("entity_id"),
    messageId: uuid("message_id").references(() => messagingMessages.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** When Web Push should next try this row. Null when no push is pending. */
    pushDueAt: timestamp("push_due_at", { withTimezone: true }),
    pushAttempts: integer("push_attempts").default(0).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.recipientActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.entityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    unique("notification_event_recipient_unique").on(table.recipientActorEntityId, table.eventKey),
    check(
      "notification_target_check",
      sql`(${table.entityId} IS NULL) <> (${table.messageId} IS NULL)`,
    ),
    index("notification_recipient_idx").on(
      table.organizationId,
      table.recipientActorEntityId,
      table.createdAt,
      table.id,
    ),
    index("notification_unread_idx")
      .on(table.organizationId, table.recipientActorEntityId, table.createdAt, table.id)
      .where(sql`${table.readAt} IS NULL`),
    index("notification_message_idx")
      .on(table.messageId)
      .where(sql`${table.messageId} IS NOT NULL`),
    index("notification_read_created_idx")
      .on(table.createdAt)
      .where(sql`${table.readAt} IS NOT NULL`),
    index("notification_entity_idx")
      .on(table.organizationId, table.entityId)
      .where(sql`${table.entityId} IS NOT NULL`),
    index("notification_push_due_idx")
      .on(table.pushDueAt)
      .where(sql`${table.pushDueAt} IS NOT NULL`),
  ],
);
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";
