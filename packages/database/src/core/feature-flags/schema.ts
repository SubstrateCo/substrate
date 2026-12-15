import type { FlagChange } from "@substrate/contracts/feature-flags";

import { user } from "../authentication/schema";
import { member, organization } from "../organizations/schema";
import {
  boolean,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const updatedAt = () => timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();
export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  defaultEnabled: boolean("default_enabled").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: updatedAt(),
});
const override = () => ({
  flagKey: text("flag_key")
    .notNull()
    .references(() => featureFlags.key, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull(),
  enabled: boolean("enabled").notNull(),
  updatedAt: updatedAt(),
});
export const organizationFlags = pgTable("organization_feature_flags", override(), (t) => [
  primaryKey({ columns: [t.organizationId, t.flagKey] }),
  foreignKey({ columns: [t.organizationId], foreignColumns: [organization.id] }).onDelete(
    "cascade",
  ),
  index("organization_flags_key_idx").on(t.flagKey),
]);
export const memberFlags = pgTable(
  "member_feature_flags",
  {
    ...override(),
    userId: text("user_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId, t.flagKey] }),
    foreignKey({
      columns: [t.organizationId, t.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    index("member_flags_key_idx").on(t.flagKey),
  ],
);

type FlagFacts = typeof featureFlags.$inferSelect | { enabled: boolean };
// Operator security events survive flag deletion, but never an organization purge.
export const flagAudit = pgTable(
  "operator_flag_audit",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    flagKey: text("flag_key").notNull(),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    targetUserId: text("target_user_id").references(() => user.id, { onDelete: "set null" }),
    operatorUserId: text("operator_user_id").references(() => user.id, { onDelete: "set null" }),
    operatorEmail: text("operator_email").notNull(),
    action: text("action").$type<FlagChange["action"]>().notNull(),
    reason: text("reason").notNull(),
    before: jsonb("before").$type<FlagFacts>(),
    after: jsonb("after").$type<FlagFacts>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("flag_audit_key_idx").on(t.flagKey, t.createdAt),
    index("flag_audit_org_idx").on(t.organizationId),
  ],
);
