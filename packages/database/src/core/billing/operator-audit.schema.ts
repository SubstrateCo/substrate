import type { OperatorBillingAction } from "@substrate/contracts/operator";

import { user } from "../authentication/schema";
import { organization } from "../organizations/schema";
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export interface OperatorBillingFacts {
  complimentary: boolean;
  complimentaryUntil: string | null;
  complimentaryNote: string | null;
  trialEndsAt: string | null;
  subscriptionStatus: string | null;
}

// Operator security audit is separate from record activity: no workspace actor is provisioned.
export const operatorBillingAudit = pgTable(
  "operator_billing_audit",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    operatorUserId: text("operator_user_id").references(() => user.id, { onDelete: "set null" }),
    operatorEmail: text("operator_email").notNull(),
    action: text("action").$type<OperatorBillingAction>().notNull(),
    reason: text("reason").notNull(),
    before: jsonb("before").$type<OperatorBillingFacts>().notNull(),
    after: jsonb("after").$type<OperatorBillingFacts>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("operator_billing_audit_page_idx").on(table.organizationId, table.createdAt, table.id),
    index("operator_billing_audit_user_idx").on(table.operatorUserId),
  ],
);
