import type { AgentOptionalAppId } from "@substrate/contracts/agents";
import type { MarketplaceInstallation } from "@substrate/contracts/agents/marketplace";

import { user } from "../authentication/schema";
import { desktopDevices } from "../devices/schema";
import { idColumn } from "../ids";
import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  jsonb,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const userAgents = pgTable(
  "user_agents",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The one organization the agent works in. Its actor exists only there. */
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    instructions: text("instructions").notNull(),
    harness: text("harness", { enum: ["opencode", "claude", "codex"] }).notNull(),
    model: text("model"),
    memoryModel: text("memory_model"),
    maxConcurrentTurns: integer("max_concurrent_turns").notNull().default(3),
    avatarCode: text("avatar_code").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    disabledApps: jsonb("disabled_apps").$type<AgentOptionalAppId[]>().notNull().default([]),
    substrateGuide: boolean("substrate_guide").notNull().default(true),
    homeDeviceId: uuid("home_device_id"),
    marketplace: jsonb("marketplace").$type<MarketplaceInstallation>(),
    marketplaceInstallKey: uuid("marketplace_install_key"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    unique("user_agents_owner_id_unique").on(table.userId, table.id),
    uniqueIndex("user_agents_marketplace_install_unique")
      .on(table.organizationId, table.userId, table.marketplaceInstallKey)
      .where(sql`${table.deletedAt} IS NULL`),
    foreignKey({
      name: "user_agent_home_device_owner_fk",
      columns: [table.userId, table.homeDeviceId],
      foreignColumns: [desktopDevices.userId, desktopDevices.id],
    }),
    check("user_agents_avatar_code_check", sql`${table.avatarCode} ~ '^1[0-9a-z]{5}$'`),
    check("user_agents_concurrency_check", sql`${table.maxConcurrentTurns} BETWEEN 1 AND 3`),
  ],
);
