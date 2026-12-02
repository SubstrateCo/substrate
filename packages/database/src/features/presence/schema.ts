import type { PresenceMode } from "@substrate/contracts/presence";

import { user } from "../../core/authentication/schema";
import { member } from "../../core/organizations/schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const presenceAccountPreferences = pgTable(
  "presence_account_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    mode: text("mode").$type<PresenceMode>().default("automatic").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    check(
      "presence_expiration_mode_check",
      sql`${table.expiresAt} IS NULL OR ${table.mode} = 'away'`,
    ),
  ],
);

export const presencePreferences = pgTable(
  "presence_preferences",
  {
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    sharing: boolean("sharing").default(true).notNull(),
    partnerSharing: boolean("partner_sharing").default(true).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
  ],
);
