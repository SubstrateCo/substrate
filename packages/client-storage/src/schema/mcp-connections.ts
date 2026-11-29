import type { McpConnection } from "@substrate/contracts/harness-runtime";

import { foreignKey, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** MCP connections on this desktop, one row per connection in an organization. */
export const mcpConnections = sqliteTable(
  "mcp_connections",
  {
    organizationId: text("organization_id").notNull(),
    id: text("id").notNull(),
    /** The validated connection, without secret values. */
    config: text("config", { mode: "json" }).$type<McpConnection>().notNull(),
    /** The server's own icon as a data URI, from its serverInfo when Substrate last connected. */
    icon: text("icon"),
    createdAt: integer("created_at").notNull(),
    /** Changes with every saved edit, including secret values. Sessions reopen on a change. */
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

/** The agents that use each connection. */
export const agentMcpConnections = sqliteTable(
  "agent_mcp_connections",
  {
    organizationId: text("organization_id").notNull(),
    agentId: text("agent_id").notNull(),
    connectionId: text("connection_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.agentId, table.connectionId] }),
    foreignKey({
      columns: [table.organizationId, table.connectionId],
      foreignColumns: [mcpConnections.organizationId, mcpConnections.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Secret values of a connection, encrypted by the desktop before they reach this file: API keys,
 * client secrets and OAuth state. The store never sees plaintext.
 */
export const mcpSecrets = sqliteTable(
  "mcp_secrets",
  {
    organizationId: text("organization_id").notNull(),
    connectionId: text("connection_id").notNull(),
    name: text("name").notNull(),
    ciphertext: text("ciphertext").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.connectionId, table.name] }),
    foreignKey({
      columns: [table.organizationId, table.connectionId],
      foreignColumns: [mcpConnections.organizationId, mcpConnections.id],
    }).onDelete("cascade"),
  ],
);
