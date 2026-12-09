import { organization } from "../../core/organizations/schema";
import { date, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Attribution survives media cleanup. No call content or credentials are retained. */
export const meetingUsageSessions = pgTable(
  "meeting_usage_sessions",
  {
    sessionId: text("session_id").primaryKey(),
    appId: text("app_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    index("meeting_usage_session_app_idx").on(t.appId, t.createdAt),
    index("meeting_usage_session_organization_idx").on(t.organizationId),
  ],
);

/** Feature-specific provider cursor and lease; no usage totals or credentials are stored. */
export const meetingUsageSources = pgTable(
  "meeting_usage_sources",
  {
    accountId: text("account_id").notNull(),
    appId: text("app_id").notNull(),
    turnKeyId: text("turn_key_id").notNull(),
    nextDay: date("next_day").notNull(),
    leaseId: uuid("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.appId, t.turnKeyId] })],
);
