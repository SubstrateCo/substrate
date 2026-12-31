import type {
  AgentSessionKey,
  AgentSessionKind,
  AgentSessionResetReason,
  AgentSessionStatus,
} from "@substrate/contracts/agent-work";

import { entities } from "../../../core/entities/schema";
import { idColumn } from "../../../core/ids";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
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

export const agentSessions = pgTable(
  "agent_sessions",
  {
    id: idColumn(),
    ...agentWorkColumns(),
    key: text("key").$type<AgentSessionKey>().notNull(),
    kind: text("kind").$type<AgentSessionKind>().notNull(),
    taskEntityId: uuid("task_entity_id").generatedAlwaysAs(
      sql`CASE WHEN kind = 'task' THEN substring(split_part(key, ':', 2) from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid END`,
    ),
    subscriptionId: uuid("subscription_id").generatedAlwaysAs(
      sql`CASE WHEN kind = 'subscription' THEN substring(split_part(key, ':', 2) from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid END`,
    ),
    originConversationId: uuid("origin_conversation_id"),
    originThreadId: uuid("origin_thread_id"),
    destinationConversationId: uuid("destination_conversation_id"),
    destinationThreadId: uuid("destination_thread_id"),
    status: text("status").$type<AgentSessionStatus>().notNull().default("idle"),
    resetGeneration: integer("reset_generation").notNull().default(0),
    sourceRevision: integer("source_revision"),
    resetReason: text("reset_reason").$type<AgentSessionResetReason>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    ...agentWorkForeignKeys(table, "agent_sessions"),
    unique("agent_sessions_agent_key_unique").on(
      table.organizationId,
      table.userAgentId,
      table.key,
    ),
    unique("agent_sessions_agent_unique").on(table.organizationId, table.userAgentId, table.id),
    foreignKey({
      name: "agent_sessions_origin_conversation_fk",
      columns: [table.originConversationId],
      foreignColumns: [messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_sessions_destination_conversation_fk",
      columns: [table.destinationConversationId],
      foreignColumns: [messagingConversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_sessions_origin_thread_fk",
      columns: [table.originConversationId, table.originThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "agent_sessions_destination_thread_fk",
      columns: [table.destinationConversationId, table.destinationThreadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "agent_sessions_task_entity_fk",
      columns: [table.organizationId, table.taskEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    index("agent_sessions_task_entity_idx")
      .on(table.organizationId, table.taskEntityId)
      .where(sql`${table.taskEntityId} IS NOT NULL`),
    index("agent_sessions_subscription_idx")
      .on(table.userAgentId, table.subscriptionId)
      .where(sql`${table.subscriptionId} IS NOT NULL`),
    index("agent_sessions_origin_idx").on(table.originConversationId),
    index("agent_sessions_destination_idx").on(table.destinationConversationId),
    // Status views read max(updated_at) per agent inside an organization.
    index("agent_sessions_agent_updated_idx").on(
      table.organizationId,
      table.userAgentId,
      table.updatedAt,
    ),
    check("agent_sessions_key_check", sql`length(${table.key}) BETWEEN 1 AND 200`),
    check("agent_sessions_reset_check", sql`${table.resetGeneration} >= 0`),
  ],
);
