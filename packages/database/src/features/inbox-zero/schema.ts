import type { InboxSource } from "@substrate/contracts/inbox-zero";

import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { messagingConversations } from "../messaging/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

const owner = () => ({
  organizationId: text("organization_id").notNull(),
  actorEntityId: uuid("actor_entity_id").notNull(),
});

/** Personal workspace settings, not a shared record or a permission grant. */
export const inboxZeroConfigs = pgTable(
  "inbox_zero_configs",
  {
    ...owner(),
    revision: integer("revision").default(0).notNull(),
    defaultView: boolean("default_view").default(false).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.actorEntityId] }),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }).onDelete("cascade"),
    check("inbox_zero_configs_revision_check", sql`${table.revision} >= 0`),
  ],
);

export const inboxZeroSources = pgTable(
  "inbox_zero_sources",
  {
    ...owner(),
    id: uuid("id").notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull(),
    kind: text("kind").$type<InboxSource["kind"]>().notNull(),
    position: integer("position").notNull(),
    projectEntityId: uuid("project_entity_id"),
    conversationId: uuid("conversation_id"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.actorEntityId, table.id] }),
    foreignKey({
      columns: [table.organizationId, table.actorEntityId],
      foreignColumns: [inboxZeroConfigs.organizationId, inboxZeroConfigs.actorEntityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.projectEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.conversationId],
      foreignColumns: [messagingConversations.organizationId, messagingConversations.id],
    }).onDelete("cascade"),
    check(
      "inbox_zero_sources_reference_check",
      sql`(${table.kind} = 'tasks' AND ${table.conversationId} IS NULL)
        OR (${table.kind} = 'channel' AND ${table.projectEntityId} IS NULL AND ${table.conversationId} IS NOT NULL)`,
    ),
    check("inbox_zero_sources_position_check", sql`${table.position} >= 0`),
    index("inbox_zero_sources_project_idx").on(table.organizationId, table.projectEntityId),
    index("inbox_zero_sources_conversation_idx").on(table.organizationId, table.conversationId),
  ],
);
