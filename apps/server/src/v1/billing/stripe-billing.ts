import {
  billingByStripeCustomer,
  endedSubscriptionStatuses,
  readOrganizationBilling,
  storeStripeCustomer,
  storeStripeSubscription,
  stripeCustomerDetails,
  trialSubscriptionLeadMs,
  type Database,
  type StripeBillingWork,
  type StripeSubscriptionFacts,
} from "@substrate/database/trusted";

import type { StripeBilling, StripeSeatSubscription } from "../../integrations/stripe/types";
import type { CommittedPublisher } from "../../shared/committed";

const ended = new Set<string>(endedSubscriptionStatuses);
const isEnded = (subscription: { status: string }) => ended.has(subscription.status);

/**
 * The subscription billing follows among a customer's subscriptions: the newest one that can
 * continue, else an `incomplete` one, else the newest one that ended. Subscriptions without the
 * seat price are not ours to follow.
 */
function currentSubscription(subscriptions: StripeSeatSubscription[]) {
  const rank = (subscription: StripeSeatSubscription) => {
    if (isEnded(subscription)) return 0;
    return subscription.status === "incomplete" ? 1 : 2;
  };
  return (
    subscriptions
      .filter((subscription) => subscription.seatItem)
      .toSorted((a, b) => rank(b) - rank(a) || b.created.getTime() - a.created.getTime())
      .at(0) ?? null
  );
}

function subscriptionFacts(subscription: StripeSeatSubscription): StripeSubscriptionFacts {
  return {
    subscriptionId: subscription.id,
    status: subscription.status,
    // Our trial end follows Stripe's only while the subscription is in its trial.
    trialEndsAt: subscription.status === "trialing" ? subscription.trialEnd : null,
    endedAt: subscription.endedAt,
    currentPeriodEnd: subscription.seatItem?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    seats: subscription.seatItem?.quantity ?? null,
  };
}

/** Idempotency keys: a retry, or another server instance, gets the object the first call made. */
const stripeKeys = {
  customer: (organizationId: string) => `substrate-customer-${organizationId}`,
  trial: (organizationId: string, trialEnd: Date) =>
    `substrate-trial-${organizationId}-${Math.floor(trialEnd.getTime() / 1000)}`,
};

/**
 * Reads after a write until Stripe answers what was written. More reads than this mean Stripe
 * keeps changing; the sync fails, and Stripe sends the event again (or the loop retries).
 */
const convergeReads = 4;

/**
 * Billing's Stripe work. Every Stripe call runs outside a database transaction. Every write of
 * Stripe's state goes through `syncCustomer`, which reads Stripe again after it writes, so a
 * handler whose read is older than another's cannot leave its state behind. Every step can run
 * again.
 */
export function createStripeBillingWork(deps: {
  db: Database;
  publish: CommittedPublisher;
  stripe: StripeBilling;
}) {
  const { db, publish, stripe } = deps;

  /** The organization's Stripe customer, created on first use. */
  async function ensureCustomer(organizationId: string, known: string | null) {
    if (known) return known;
    const details = await stripeCustomerDetails(db, organizationId);
    if (!details) throw new Error("The organization no longer exists.");
    const created = await stripe.createCustomer(
      { organizationId, name: details.name, email: details.email },
      stripeKeys.customer(organizationId),
    );
    const stored = await publish(await storeStripeCustomer(db, organizationId, created));
    if (!stored) throw new Error("The organization has no billing row.");
    return stored;
  }

  /**
   * Reads the customer's subscriptions (and paid invoices, until the first) from Stripe and writes
   * them to the customer's organization, then reads again until a read taken after its own write
   * matches what it wrote. Whichever sync writes last has therefore seen Stripe after that write,
   * so crossed syncs end on Stripe's newest state, whatever order their reads and writes took.
   * The guarded write makes the extra reads cost no write and no hint. Returns false when no
   * organization has the customer.
   */
  async function syncCustomer(customerId: string) {
    const row = await billingByStripeCustomer(db, customerId);
    if (!row) return false;
    let everPaid = row.everPaid;
    let written: string | null = null;
    for (let read = 0; read < convergeReads; read++) {
      const current = currentSubscription(await stripe.subscriptions(customerId));
      everPaid ||= await stripe.hasPaidInvoice(customerId);
      const subscription = current && subscriptionFacts(current);
      const facts = JSON.stringify([subscription, everPaid]);
      if (facts === written) return true;
      await publish(await storeStripeSubscription(db, { customerId, subscription, everPaid }));
      written = facts;
    }
    throw new Error("Stripe kept changing while billing was synced.");
  }

  return {
    ensureCustomer,
    syncCustomer,

    /**
     * Brings one organization's Stripe objects in line with its row (`stripeBillingWork`): a
     * customer and a trial subscription while its trial runs, the seat quantity of its members,
     * no live subscription while it is complimentary, and Stripe's own changes at a trial or
     * period end that no webhook reported. Returns true when only that last check ran: its row
     * may still look due until Stripe acts, so the loop waits a backstop before checking again.
     */
    async provision(row: StripeBillingWork, now: Date) {
      const trialRuns =
        !row.complimentary &&
        row.trialEndsAt !== null &&
        row.trialEndsAt.getTime() > now.getTime() + trialSubscriptionLeadMs;
      if (trialRuns && (!row.stripeCustomerId || !row.stripeSubscriptionId)) {
        const customerId = await ensureCustomer(row.organizationId, row.stripeCustomerId);
        if (row.stripeSubscriptionId) return false;
        // A subscription stored in Stripe but not here (a lost write, checkout) is adopted.
        const existing = currentSubscription(await stripe.subscriptions(customerId));
        if (!existing || isEnded(existing))
          await stripe.createTrialSubscription(
            {
              customerId,
              organizationId: row.organizationId,
              seats: row.seats,
              trialEnd: row.trialEndsAt!,
            },
            stripeKeys.trial(row.organizationId, row.trialEndsAt!),
          );
        await syncCustomer(customerId);
        return false;
      }
      if (!row.stripeCustomerId || !row.stripeSubscriptionId) return false;
      if (row.complimentary) await stripe.cancel(row.stripeSubscriptionId);
      else if (row.stripeSeats !== row.seats)
        await stripe.setSeats({ subscriptionId: row.stripeSubscriptionId, seats: row.seats });
      else {
        await syncCustomer(row.stripeCustomerId);
        return true;
      }
      await syncCustomer(row.stripeCustomerId);
      return false;
    },
    /**
     * Before an organization's purge: cancels its subscriptions at once. The customer stays, with
     * its invoices, as the financial record. Safe to run again.
     */
    async releaseBillingForPurge(organizationId: string) {
      const row = await readOrganizationBilling(db, organizationId);
      if (!row?.stripeCustomerId) return;
      for (const subscription of await stripe.subscriptions(row.stripeCustomerId))
        if (!isEnded(subscription)) await stripe.cancel(subscription.id);
    },
  };
}
export type StripeBillingWorkService = ReturnType<typeof createStripeBillingWork>;
