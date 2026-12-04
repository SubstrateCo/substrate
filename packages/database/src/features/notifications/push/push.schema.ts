import { session, user } from "../../../core/authentication/schema";
import { idColumn } from "../../../core/ids";
import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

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
