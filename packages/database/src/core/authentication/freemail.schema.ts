import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Server-wide provider state, not an organization-owned workspace record.
export const freemailList = pgTable("auth_freemail_list", {
  id: text("id").primaryKey(),
  domains: jsonb("domains").$type<string[]>().default([]).notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
  leaseToken: text("lease_token"),
});
