import type {
  NativePushPlatform,
  NativePushProvider,
} from "@substrate/contracts/notifications/push";

import { session, user } from "../../../core/authentication/schema";
import { idColumn } from "../../../core/ids";
import { member } from "../../../core/organizations/schema";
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
} from "drizzle-orm/pg-core";

/**
 * One browser's Web Push subscription. It belongs to the session that created it, so signing out
 * removes it. One subscription receives alerts from every workspace of the account.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("push_subscriptions_endpoint_unique").on(table.endpoint),
    check("push_subscriptions_endpoint_check", sql`length(${table.endpoint}) BETWEEN 1 AND 2048`),
    check("push_subscriptions_p256dh_check", sql`length(${table.p256dh}) BETWEEN 1 AND 200`),
    check("push_subscriptions_auth_check", sql`length(${table.auth}) BETWEEN 1 AND 100`),
  ],
);

/**
 * One native app install's push token. Like a browser subscription it belongs to the session that
 * saved it, so signing out or an expired session stops delivery, and it receives alerts from
 * every workspace of the account. `provider` names the service the token belongs to.
 */
export const nativePushDevices = pgTable(
  "native_push_devices",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    provider: text("provider").$type<NativePushProvider>().notNull(),
    token: text("token").notNull(),
    platform: text("platform").$type<NativePushPlatform>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("native_push_devices_provider_token_unique").on(table.provider, table.token),
    check("native_push_devices_token_check", sql`length(${table.token}) BETWEEN 1 AND 256`),
  ],
);

/**
 * A Web Push for one of the owner's agent Needs you items or routines awaiting approval. The row
 * stays while its item waits, so each key is pushed once. Leaving the workspace removes it.
 */
export const agentPushes = pgTable(
  "agent_pushes",
  {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    /** The item's Focus key, such as `request:<id>`. */
    key: text("key").notNull(),
    /** When Web Push should next try this row. Null when no push is pending. */
    pushDueAt: timestamp("push_due_at", { withTimezone: true }),
    pushAttempts: integer("push_attempts").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    unique("agent_pushes_user_key_unique").on(table.userId, table.key),
    check("agent_pushes_key_check", sql`length(${table.key}) BETWEEN 1 AND 200`),
    index("agent_push_due_idx")
      .on(table.pushDueAt)
      .where(sql`${table.pushDueAt} IS NOT NULL`),
  ],
);
