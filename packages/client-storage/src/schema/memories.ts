import type { MemoryScope, MemorySource } from "@substrate/contracts/agent-work";

import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const memories = sqliteTable(
  "memories",
  {
    id: text("id").notNull(),
    organizationId: text("organization_id").notNull(),
    userAgentId: text("user_agent_id").notNull(),
    scopeKey: text("scope_key").notNull(),
    scopeKind: text("scope_kind").$type<MemoryScope["kind"]>().notNull(),
    scopeId: text("scope_id"),
    text: text("text").notNull(),
    expiresAt: integer("expires_at"),
    originTurnId: text("origin_turn_id"),
    originConversationId: text("origin_conversation_id"),
    originThreadId: text("origin_thread_id"),
    originPrivate: integer("origin_private", { mode: "boolean" }).notNull().default(false),
    sources: text("sources", { mode: "json" }).$type<MemorySource[]>().notNull().default([]),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    removedAt: integer("removed_at"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userAgentId, table.id] }),
    index("memories_scope").on(table.organizationId, table.userAgentId, table.scopeKey),
  ],
);

export const memoryReflections = sqliteTable(
  "memory_reflections",
  {
    organizationId: text("organization_id").notNull(),
    userAgentId: text("user_agent_id").notNull(),
    through: text("through").notNull(),
    reflectedAt: integer("reflected_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.userAgentId] })],
);
