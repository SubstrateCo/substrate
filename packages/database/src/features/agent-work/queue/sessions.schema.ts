import type {
  AgentSessionKind,
  AgentSessionResetReason,
  AgentSessionStatus,
} from "@substrate/contracts/agent-work";

import { idColumn } from "../../../core/ids";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { agentWorkColumns, agentWorkForeignKeys } from "../provenance.schema";
import { sql } from "drizzle-orm";
import {
  boolean,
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
    key: text("key").notNull(),
    kind: text("kind").$type<AgentSessionKind>().notNull(),
    originConversationId: uuid("origin_conversation_id"),
    originThreadId: uuid("origin_thread_id"),
    destinationConversationId: uuid("destination_conversation_id"),
    destinationThreadId: uuid("destination_thread_id"),
    status: text("status").$type<AgentSessionStatus>().notNull().default("idle"),
    resetGeneration: integer("reset_generation").notNull().default(0),
    goalStarts: integer("goal_starts").notNull().default(0),
    goalToolCalls: integer("goal_tool_calls").notNull().default(0),
    goalProposals: integer("goal_proposals").notNull().default(0),
    goalTokens: integer("goal_tokens").notNull().default(0),
    goalElapsedMs: integer("goal_elapsed_ms").notNull().default(0),
    reportSent: boolean("report_sent").notNull().default(false),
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
    index("agent_sessions_origin_idx").on(table.originConversationId),
    index("agent_sessions_destination_idx").on(table.destinationConversationId),
    check("agent_sessions_key_check", sql`length(${table.key}) BETWEEN 1 AND 200`),
    check("agent_sessions_reset_check", sql`${table.resetGeneration} >= 0`),
  ],
);
