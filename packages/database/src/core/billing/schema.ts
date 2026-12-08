import type { SubscriptionStatus } from "@substrate/contracts/billing";

import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One row per organization: the facts that decide whether its members may use it. The access
 * state, the lock start and the deletion date are derived on read (`billingAccess`), never stored.
 * The Stripe columns mirror one subscription per organization; extra subscription items (add-ons,
 * usage) belong to that subscription, not to new columns here.
 */
export const organizationBilling = pgTable(
  "organization_billing",
  {
    // The organization purge removes the row through this cascade.
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    complimentary: boolean("complimentary").default(false).notNull(),
    /** Null: complimentary without an end. */
    complimentaryUntil: timestamp("complimentary_until", { withTimezone: true }),
    /** Why the organization is complimentary, for operators. */
    complimentaryNote: text("complimentary_note"),
    stripeCustomerId: text("stripe_customer_id").unique(),
    stripeSubscriptionId: text("stripe_subscription_id").unique(),
    subscriptionStatus: text("subscription_status").$type<SubscriptionStatus>(),
    /**
     * The seat quantity Stripe last reported for the subscription's seat item. Seat sync compares
     * it with the organization's `member` rows and updates Stripe when they differ.
     */
    stripeSeats: integer("stripe_seats"),
    /** When the last subscription ended (Stripe `ended_at`); a paid lock starts here. */
    subscriptionEndedAt: timestamp("subscription_ended_at", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
    /** Set by the first paid invoice; decides how long a lock lasts before deletion. */
    everPaid: boolean("ever_paid").default(false).notNull(),
    /**
     * The lock (its start, `lockedAt`) whose "locked" mail went to the owners. A lock with another
     * start is a new lock period, whose mails are not sent yet. The deletion job writes it.
     */
    notifiedLockAt: timestamp("notified_lock_at", { withTimezone: true }),
    /** When the final warning of the `notifiedLockAt` lock went out. No purge before it + 2 days. */
    finalWarningSentAt: timestamp("final_warning_sent_at", { withTimezone: true }),
    /**
     * A deletion job instance mails or purges the organization until then. After a failure it
     * holds the retry time, so no instance tries again before it.
     */
    deletionLeaseUntil: timestamp("deletion_lease_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Access always starts somewhere: a trial, or a complimentary grant.
    check(
      "organization_billing_access_start",
      sql`${table.complimentary} OR ${table.trialEndsAt} IS NOT NULL`,
    ),
    check(
      "organization_billing_complimentary_fields",
      sql`${table.complimentary} OR (${table.complimentaryUntil} IS NULL AND ${table.complimentaryNote} IS NULL)`,
    ),
    // billingNoteMaxLength
    check("organization_billing_note_length", sql`length(${table.complimentaryNote}) <= 500`),
    check(
      "organization_billing_subscription_customer",
      sql`${table.stripeSubscriptionId} IS NULL OR ${table.stripeCustomerId} IS NOT NULL`,
    ),
    // The final warning belongs to a notified lock.
    check(
      "organization_billing_final_warning_lock",
      sql`${table.finalWarningSentAt} IS NULL OR ${table.notifiedLockAt} IS NOT NULL`,
    ),
  ],
);
