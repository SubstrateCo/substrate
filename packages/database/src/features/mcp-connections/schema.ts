import type { ManagedConnection } from "@substrate/contracts/mcp-connections";
import type { GoogleAccount } from "@substrate/contracts/mcp-connections/google";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { member, organization } from "../../core/organizations/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Integration configuration is not searchable workspace content. Only ciphertext enters these rows.
export const managedMcpConnections = pgTable(
  "managed_mcp_connections",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    ownerUserId: text("owner_user_id").notNull(),
    name: text("name").notNull(),
    tier: text("tier").$type<ManagedConnection["tier"]>().notNull(),
    endpoint: text("endpoint").notNull(),
    auth: text("auth").$type<ManagedConnection["auth"]>().notNull(),
    headerName: text("header_name"),
    tools: jsonb("tools").$type<string[]>().notNull(),
    oauth: jsonb("oauth").$type<ManagedConnection["oauth"]>(),
    encryptedSecret: text("encrypted_secret"),
    revision: integer("revision").default(1).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.id] }),
    foreignKey({
      columns: [t.organizationId, t.ownerUserId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    check("managed_mcp_revision_positive", sql`${t.revision} > 0`),
  ],
);

export const managedMcpGrants = pgTable(
  "managed_mcp_grants",
  {
    organizationId: text("organization_id").notNull(),
    connectionId: text("connection_id").notNull(),
    userId: text("user_id").notNull(),
    encryptedGrant: text("encrypted_grant"),
    googleAccount: jsonb("google_account").$type<GoogleAccount>(),
    version: integer("version").default(1).notNull(),
    refreshLeaseId: text("refresh_lease_id"),
    refreshLeaseExpiresAt: timestamp("refresh_lease_expires_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.connectionId, t.userId] }),
    foreignKey({
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [managedMcpConnections.organizationId, managedMcpConnections.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    check("managed_mcp_grant_version_positive", sql`${t.version} > 0`),
  ],
);

export const managedMcpOAuthStates = pgTable(
  "managed_mcp_oauth_states",
  {
    organizationId: text("organization_id").notNull(),
    stateHash: text("state_hash").notNull(),
    connectionId: text("connection_id").notNull(),
    userId: text("user_id").notNull(),
    encryptedState: text("encrypted_state").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revision: integer("revision").notNull(),
    grantVersion: integer("grant_version").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.stateHash] }),
    foreignKey({
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [managedMcpConnections.organizationId, managedMcpConnections.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
  ],
);

export const managedMcpAssignments = pgTable(
  "managed_mcp_assignments",
  {
    organizationId: text("organization_id").notNull(),
    connectionId: text("connection_id").notNull(),
    userId: text("user_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    budgetDay: date("budget_day")
      .notNull()
      .default(sql`(now() at time zone 'UTC')::date`),
    callsToday: integer("calls_today").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.connectionId, t.agentId] }),
    foreignKey({
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [managedMcpConnections.organizationId, managedMcpConnections.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.agentId],
      foreignColumns: [actors.organizationId, actors.userAgentId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.userId, t.agentId],
      foreignColumns: [userAgents.userId, userAgents.id],
    }).onDelete("cascade"),
    check("managed_mcp_assignment_budget", sql`${t.callsToday} >= 0 and ${t.callsToday} <= 100`),
  ],
);
