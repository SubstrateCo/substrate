import type { AgentOptionalAppId } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { user } from "../authentication/schema";
import { idColumn } from "../ids";
import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import { boolean, check, jsonb, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

/**
 * A hosted assistant of another provider that calls the server with an API key. It belongs to one
 * owner in one organization and acts with its owner's access through its agent actor.
 */
export const externalAssistants = pgTable(
  "external_assistants",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text("provider").$type<ExternalProvider>().notNull(),
    name: text("name").notNull(),
    /** The owner's own label, to group assistants by provider account. */
    label: text("label"),
    instructions: text("instructions").notNull().default(""),
    avatarCode: text("avatar_code").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    disabledApps: jsonb("disabled_apps").$type<AgentOptionalAppId[]>().notNull().default([]),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** OAuth tokens issued before this instant are refused; null when no OAuth connection exists. */
    oauthConnectedAt: timestamp("oauth_connected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    unique("external_assistants_owner_id_unique").on(table.userId, table.id),
    check("external_assistants_avatar_code_check", sql`${table.avatarCode} ~ '^1[0-9a-z]{5}$'`),
  ],
);
