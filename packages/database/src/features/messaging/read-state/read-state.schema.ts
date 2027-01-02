import { actors } from "../../../core/actors/schema";
import { messagingConversations, messagingMessages } from "../schema";
import {
  boolean,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** Moved messages whose state the cursor cannot preserve, including unreads in a live view. */
export const messagingReadExceptions = pgTable(
  "messaging_read_exceptions",
  {
    organizationId: text("organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messagingMessages.id, { onDelete: "cascade" }),
    unread: boolean("unread").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.actorEntityId, table.messageId] }),
    index("messaging_read_exceptions_message_idx").on(table.messageId),
    foreignKey({
      name: "messaging_read_exceptions_actor_fk",
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
  ],
);

export const messagingReadPositions = pgTable(
  "messaging_read_positions",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => messagingConversations.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    messageId: uuid("message_id").notNull(),
    messageCreatedAt: timestamp("message_created_at", { withTimezone: true }).notNull(),
    viewingUntil: timestamp("viewing_until", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.actorEntityId] }),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
  ],
);

export const messagingThreadReadPositions = pgTable(
  "messaging_thread_read_positions",
  {
    conversationId: uuid("conversation_id").notNull(),
    threadId: uuid("thread_id").notNull(),
    organizationId: text("organization_id").notNull(),
    actorEntityId: uuid("actor_entity_id").notNull(),
    messageId: uuid("message_id").notNull(),
    messageCreatedAt: timestamp("message_created_at", { withTimezone: true }).notNull(),
    viewingUntil: timestamp("viewing_until", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.actorEntityId] }),
    // Unread reply counts load an actor's thread read positions once (optionally scoped to one conversation).
    index("messaging_thread_read_positions_actor_idx").on(
      table.actorEntityId,
      table.conversationId,
      table.threadId,
    ),
    foreignKey({
      name: "messaging_thread_read_positions_thread_fk",
      columns: [table.conversationId, table.threadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "messaging_thread_read_positions_actor_fk",
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
  ],
);
