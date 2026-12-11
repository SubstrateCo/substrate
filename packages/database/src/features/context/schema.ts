import type { ContextEntityType } from "@substrate/contracts/context/input";
import type { MessageReferencePurpose } from "@substrate/contracts/messaging/references";

import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { entityType } from "../../core/entities/type";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const messageEntityReferences = pgTable(
  "message_entity_references",
  {
    organizationId: text("organization_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    entityId: uuid("entity_id").notNull(),
    entityType: entityType("entity_type").$type<ContextEntityType>().notNull(),
    purpose: text("purpose").$type<MessageReferencePurpose>().notNull(),
    createdByActorEntityId: uuid("created_by_actor_entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.entityId, table.purpose] }),
    foreignKey({
      columns: [table.organizationId, table.conversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.conversationId, table.messageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.createdByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    index("message_reference_target_idx").on(table.organizationId, table.entityId),
    index("message_reference_conversation_idx").on(table.conversationId),
    uniqueIndex("message_reference_discussion_unique")
      .on(table.organizationId, table.entityId)
      .where(sql`${table.purpose} = 'discussion'`),
    index("message_reference_discussion_thread_idx")
      .on(table.conversationId, table.messageId)
      .where(sql`${table.purpose} = 'discussion'`),
  ],
);
