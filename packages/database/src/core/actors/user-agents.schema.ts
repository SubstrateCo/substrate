import type { AgentKind, AgentOptionalAppId } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { user } from "../authentication/schema";
import { desktopDevices } from "../devices/schema";
import { idColumn } from "../ids";
import { organization } from "../organizations/schema";
import { eq, sql } from "drizzle-orm";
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
  uuid,
} from "drizzle-orm/pg-core";

/**
 * An agent of one owner in one organization. A harness agent runs in turns on its owner's home
 * desktop. An external agent is a hosted assistant of a provider: it has no harness, home device or
 * model, and its connection is in `external_assistants`.
 */
export const userAgents = pgTable(
  "user_agents",
  {
    id: idColumn(),
    kind: text("kind").$type<AgentKind>().notNull().default("harness"),
    /** The external agent's provider. */
    provider: text("provider").$type<ExternalProvider>(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The one organization the agent works in. Its actor exists only there. */
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    instructions: text("instructions").notNull(),
    harness: text("harness", { enum: ["opencode", "claude", "codex"] }),
    model: text("model"),
    memoryModel: text("memory_model"),
    maxConcurrentTurns: integer("max_concurrent_turns").notNull().default(3),
    avatarCode: text("avatar_code").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    disabledApps: jsonb("disabled_apps").$type<AgentOptionalAppId[]>().notNull().default([]),
    substrateGuide: boolean("substrate_guide").notNull().default(true),
    homeDeviceId: uuid("home_device_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    unique("user_agents_owner_id_unique").on(table.userId, table.id),
    foreignKey({
      name: "user_agent_home_device_owner_fk",
      columns: [table.userId, table.homeDeviceId],
      foreignColumns: [desktopDevices.userId, desktopDevices.id],
    }),
    check("user_agents_avatar_code_check", sql`${table.avatarCode} ~ '^1[0-9a-z]{5}$'`),
    check("user_agents_concurrency_check", sql`${table.maxConcurrentTurns} BETWEEN 1 AND 3`),
    // A harness agent has a harness; an external one has a provider instead, and nothing that
    // runs on a desktop: no harness, home device or models.
    check(
      "user_agents_kind_check",
      sql`(${table.kind} = 'harness') = (${table.harness} IS NOT NULL)
        AND (${table.kind} = 'external') = (${table.provider} IS NOT NULL)
        AND (${table.kind} = 'harness' OR (${table.homeDeviceId} IS NULL
          AND ${table.model} IS NULL AND ${table.memoryModel} IS NULL))`,
    ),
  ],
);

/** The agents that the home desktop runs. Only these get sessions, turns, wakes and routines. */
export const harnessAgent = eq(userAgents.kind, "harness");
