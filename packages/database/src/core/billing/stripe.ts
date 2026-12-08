import type { SubscriptionStatus } from "@substrate/contracts/billing";

import { user } from "../authentication/schema";
import type { DatabaseExecutor } from "../executor";
import { member, organization } from "../organizations/schema";
import { billingChanged } from "./repository";
import { organizationBilling } from "./schema";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

/** Statuses of a subscription that has ended for good. It cannot be resumed or changed. */
export const endedSubscriptionStatuses = [
  "canceled",
  "incomplete_expired",
] as const satisfies SubscriptionStatus[];
/**
 * Statuses whose seat quantity can change. An `incomplete` subscription accepts only metadata
 * changes until its first invoice is paid.
 */
const seatStatuses = [
  "trialing",
  "active",
  "past_due",
  "paused",
  "unpaid",
] as const satisfies SubscriptionStatus[];

/**
 * A new trial subscription needs this much of the trial left. Closer to the end, the owner
 * subscribes through checkout after the lock instead.
 */
export const trialSubscriptionLeadMs = 60 * 60_000;

/**
 * Statuses whose period end moves at each renewal, or that end at the period end when canceled at
 * its end. A paused subscription does not renew until someone resumes it, which sends a webhook.
 */
const periodStatuses = ["active", "past_due", "unpaid"] as const satisfies SubscriptionStatus[];
/** How long after a trial or period end its webhook may take before the loop reads Stripe itself. */
const missedWebhookGraceMs = 60 * 60_000;

/**
 * The organization's members: the billed seats. Agents and invitations are not members. Drizzle
 * leaves column names unqualified in a select, so the correlation names both tables itself.
 */
const seatCount = sql<number>`(SELECT count(*) FROM "member" WHERE "member"."organization_id" = "organization_billing"."organization_id")`;

/**
 * Organizations whose Stripe objects need work at `now`: a customer or a trial subscription to
 * provision, a seat quantity that differs from the members, a complimentary organization's
 * subscription to cancel, or a trial or period end that passed more than an hour ago without the
 * webhook that changes it. `skip` leaves out organizations that wait for a retry.
 */
export async function stripeBillingWork(
  db: DatabaseExecutor,
  now: Date,
  options: { limit: number; skip?: string[] },
) {
  const live = or(
    isNull(organizationBilling.subscriptionStatus),
    notInArray(organizationBilling.subscriptionStatus, endedSubscriptionStatuses),
  );
  const missedBefore = new Date(now.getTime() - missedWebhookGraceMs);
  const rows = await db
    .select({
      organizationId: organizationBilling.organizationId,
      complimentary: organizationBilling.complimentary,
      trialEndsAt: organizationBilling.trialEndsAt,
      stripeCustomerId: organizationBilling.stripeCustomerId,
      stripeSubscriptionId: organizationBilling.stripeSubscriptionId,
      subscriptionStatus: organizationBilling.subscriptionStatus,
      stripeSeats: organizationBilling.stripeSeats,
      seats: seatCount.mapWith(Number),
    })
    .from(organizationBilling)
    .where(
      and(
        options.skip?.length
          ? notInArray(organizationBilling.organizationId, options.skip)
          : undefined,
        or(
          and(
            eq(organizationBilling.complimentary, false),
            gt(organizationBilling.trialEndsAt, new Date(now.getTime() + trialSubscriptionLeadMs)),
            or(
              isNull(organizationBilling.stripeCustomerId),
              isNull(organizationBilling.stripeSubscriptionId),
            ),
          ),
          and(
            isNotNull(organizationBilling.stripeSubscriptionId),
            live,
            or(
              eq(organizationBilling.complimentary, true),
              and(
                inArray(organizationBilling.subscriptionStatus, seatStatuses),
                sql`${organizationBilling.stripeSeats} IS DISTINCT FROM ${seatCount}`,
              ),
              // Stripe changes the subscription on its own at these times, and sends a webhook.
              // A row still unchanged an hour later missed it.
              and(
                eq(organizationBilling.subscriptionStatus, "trialing"),
                lte(organizationBilling.trialEndsAt, missedBefore),
              ),
              and(
                inArray(organizationBilling.subscriptionStatus, periodStatuses),
                lte(organizationBilling.currentPeriodEnd, missedBefore),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(organizationBilling.organizationId))
    .limit(options.limit);
  return rows;
}
export type StripeBillingWork = Awaited<ReturnType<typeof stripeBillingWork>>[number];

/** The billing row that owns a Stripe customer, or null when no organization has it. */
export async function billingByStripeCustomer(db: DatabaseExecutor, customerId: string) {
  const rows = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.stripeCustomerId, customerId));
  return rows.at(0) ?? null;
}

/** The members an organization pays for. */
export async function billedSeats(db: DatabaseExecutor, organizationId: string) {
  const [row] = await db
    .select({ seats: sql<number>`count(*)`.mapWith(Number) })
    .from(member)
    .where(eq(member.organizationId, organizationId));
  return row?.seats ?? 0;
}

/**
 * What a new Stripe customer shows: the organization's name and the first owner's email, where
 * Stripe sends receipts and trial reminders. The owner can change the email in the portal.
 */
export async function stripeCustomerDetails(db: DatabaseExecutor, organizationId: string) {
  const rows = await db
    .select({ name: organization.name, email: user.email })
    .from(organization)
    .leftJoin(member, and(eq(member.organizationId, organization.id), eq(member.role, "owner")))
    .leftJoin(user, eq(user.id, member.userId))
    .where(eq(organization.id, organizationId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return rows.at(0) ?? null;
}

/**
 * Stores the organization's Stripe customer unless it already has one. Returns the stored customer,
 * which is another one when a concurrent call stored first, or null when the row is gone.
 */
export async function storeStripeCustomer(
  db: DatabaseExecutor,
  organizationId: string,
  customerId: string,
) {
  const stored = await db
    .update(organizationBilling)
    .set({ stripeCustomerId: customerId, updatedAt: new Date() })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        isNull(organizationBilling.stripeCustomerId),
      ),
    )
    .returning({ customerId: organizationBilling.stripeCustomerId });
  if (stored.length) {
    billingChanged(db, organizationId);
    return customerId;
  }
  const rows = await db
    .select({ customerId: organizationBilling.stripeCustomerId })
    .from(organizationBilling)
    .where(eq(organizationBilling.organizationId, organizationId));
  return rows.at(0)?.customerId ?? null;
}

/** A Stripe subscription as the billing row keeps it. */
export interface StripeSubscriptionFacts {
  subscriptionId: string;
  status: SubscriptionStatus;
  /** Set while the subscription is in its trial; the row's trial end follows Stripe's. */
  trialEndsAt: Date | null;
  endedAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** The seat item's quantity, or null when the subscription has no seat item. */
  seats: number | null;
}

/**
 * Writes what Stripe reports for the organization's customer: its current subscription, when it
 * has one, and whether it ever paid. Stripe is the source; the write is guarded, so the same facts
 * again change nothing and send no hint. A subscription's end only moves later, and `ever_paid`
 * never goes back, so events in any order converge on the same row.
 */
export async function storeStripeSubscription(
  db: DatabaseExecutor,
  input: { customerId: string; subscription: StripeSubscriptionFacts | null; everPaid: boolean },
) {
  const { subscription: s } = input;
  const ended = s?.endedAt?.toISOString() ?? null;
  const values = s
    ? {
        stripeSubscriptionId: s.subscriptionId,
        subscriptionStatus: s.status,
        currentPeriodEnd: s.currentPeriodEnd,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        stripeSeats: s.seats,
        subscriptionEndedAt: sql`GREATEST(${organizationBilling.subscriptionEndedAt}, ${ended}::timestamptz)`,
        trialEndsAt: sql`COALESCE(${s.trialEndsAt?.toISOString() ?? null}::timestamptz, ${organizationBilling.trialEndsAt})`,
      }
    : {};
  const columns = s
    ? sql`(${organizationBilling.stripeSubscriptionId}, ${organizationBilling.subscriptionStatus}, ${organizationBilling.currentPeriodEnd}, ${organizationBilling.cancelAtPeriodEnd}, ${organizationBilling.stripeSeats}, ${organizationBilling.subscriptionEndedAt}, ${organizationBilling.trialEndsAt}, ${organizationBilling.everPaid})
        IS DISTINCT FROM
        (${s.subscriptionId}::text, ${s.status}::text, ${s.currentPeriodEnd?.toISOString() ?? null}::timestamptz, ${s.cancelAtPeriodEnd}::boolean, ${s.seats}::integer,
         GREATEST(${organizationBilling.subscriptionEndedAt}, ${ended}::timestamptz),
         COALESCE(${s.trialEndsAt?.toISOString() ?? null}::timestamptz, ${organizationBilling.trialEndsAt}),
         ${organizationBilling.everPaid} OR ${input.everPaid}::boolean)`
    : sql`${organizationBilling.everPaid} IS DISTINCT FROM (${organizationBilling.everPaid} OR ${input.everPaid}::boolean)`;
  const rows = await db
    .update(organizationBilling)
    .set({
      ...values,
      everPaid: sql`${organizationBilling.everPaid} OR ${input.everPaid}::boolean`,
      updatedAt: new Date(),
    })
    .where(and(eq(organizationBilling.stripeCustomerId, input.customerId), columns))
    .returning();
  const row = rows.at(0) ?? null;
  if (row) billingChanged(db, row.organizationId);
  return row;
}
