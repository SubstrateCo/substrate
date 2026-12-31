import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";

import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { accessRequests } from "../access-requests/schema";
import { entityActivity } from "../activity/schema";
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
    /** The reactor can belong to a partner workspace sharing the message's conversation. */
    reactionActorOrganizationId: text("reaction_actor_organization_id"),
    reactionActorEntityId: uuid("reaction_actor_entity_id"),
    reactionEmoji: text("reaction_emoji"),
    groupKey: text("group_key").$type<NotificationGroupKey>().notNull(),
    /** The actor can belong to a partner workspace sharing the message's conversation. */
    actorOrganizationId: text("actor_organization_id"),
    actorEntityId: uuid("actor_entity_id"),
    activityId: uuid("activity_id"),
    accessRequestId: uuid("access_request_id"),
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
    foreignKey({
      columns: [table.reactionActorOrganizationId, table.reactionActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "notification_actor_fk",
      columns: [table.actorOrganizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
    // The migration limits SET NULL to activity_id so deleting activity keeps organization_id.
    foreignKey({
      name: "notification_activity_fk",
      columns: [table.organizationId, table.activityId],
      foreignColumns: [entityActivity.organizationId, entityActivity.id],
    }).onDelete("set null"),
    // The migration limits SET NULL to access_request_id so deleting a request keeps organization_id.
    foreignKey({
      name: "notification_access_request_fk",
      columns: [table.organizationId, table.accessRequestId],
      foreignColumns: [accessRequests.organizationId, accessRequests.id],
    }).onDelete("set null"),
    check(
      "notification_reaction_actor_check",
      sql`(${table.kind} = 'reaction') =
        (${table.reactionActorOrganizationId} IS NOT NULL AND ${table.reactionActorEntityId} IS NOT NULL)
        AND (${table.reactionActorOrganizationId} IS NULL) = (${table.reactionActorEntityId} IS NULL)`,
    ),
    check(
      "notification_actor_check",
      sql`(${table.actorOrganizationId} IS NULL) = (${table.actorEntityId} IS NULL)`,
    ),
    check("notification_group_key_check", sql`length(${table.groupKey}) > 0`),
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
    index("notification_recipient_group_idx").on(
      table.organizationId,
      table.recipientActorEntityId,
      table.groupKey,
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
    index("notification_activity_idx")
      .on(table.organizationId, table.activityId)
      .where(sql`${table.activityId} IS NOT NULL`),
    index("notification_access_request_idx")
      .on(table.organizationId, table.accessRequestId)
      .where(sql`${table.accessRequestId} IS NOT NULL`),
    index("notification_push_due_idx")
      .on(table.pushDueAt)
      .where(sql`${table.pushDueAt} IS NOT NULL`),
  ],
);
