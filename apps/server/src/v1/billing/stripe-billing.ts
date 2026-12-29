import { isDeepStrictEqual } from "node:util";

import { endedSubscriptionStatuses } from "@substrate/contracts/billing";
import {
  billingByStripeCustomer,
  readOrganizationBilling,
  storeStripeCustomer,
  storeStripeSubscription,
  stripeCustomerDetails,
  type Database,
  type StripeBillingWork,
  type StripeSubscriptionFacts,
} from "@substrate/database/trusted";

import type { StripeBilling, StripeSeatSubscription } from "../../integrations/stripe/types";
import type { CommittedPublisher } from "../../shared/committed";
import type { PurgeMode } from "../organizations/purge-service";

const ended = new Set<string>(endedSubscriptionStatuses);
const isEnded = (subscription: { status: string }) => ended.has(subscription.status);

/**
 * The subscription billing follows among a customer's subscriptions: the newest one that can
 * continue, else an `incomplete` one, else the newest one that ended. Subscriptions without the
 * seat price are not ours to follow.
 */
function currentSubscription(subscriptions: StripeSeatSubscription[], ignoredId: string | null) {
  let current: StripeSeatSubscription | null = null;
  let bestRank = -1;
  for (const candidate of subscriptions) {
    if (!candidate.seatItem || candidate.id === ignoredId) continue;
    let rank = 2;
    if (isEnded(candidate)) rank = 0;
    else if (candidate.status === "incomplete") rank = 1;
    if (!current || rank > bestRank || (rank === bestRank && candidate.created > current.created)) {
      current = candidate;
      bestRank = rank;
    }
  }
  return current;
}

function subscriptionFacts(subscription: StripeSeatSubscription): StripeSubscriptionFacts {
  return {
    subscriptionId: subscription.id,
    status: subscription.status,
    trialEndsAt: subscription.status === "trialing" ? subscription.trialEnd : null,
    endedAt: subscription.endedAt,
    currentPeriodEnd: subscription.seatItem?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    seats: subscription.seatItem?.quantity ?? null,
  };
}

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
      `substrate-customer-${organizationId}`,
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
    const ignoredId = row.subscriptionStatus === null ? row.stripeSubscriptionId : null;
    let everPaid = row.everPaid;
    let written: Parameters<typeof storeStripeSubscription>[1] | null = null;
    for (let read = 0; read < convergeReads; read++) {
      const current = currentSubscription(await stripe.subscriptions(customerId), ignoredId);
      everPaid ||= await stripe.hasPaidInvoice(customerId);
      const subscription = current && subscriptionFacts(current);
      const facts = { customerId, subscription, everPaid };
      if (isDeepStrictEqual(facts, written)) return true;
      await publish(await storeStripeSubscription(db, facts));
      written = facts;
    }
    throw new Error("Stripe kept changing while billing was synced.");
  }

  return {
    ensureCustomer,
    syncCustomer,

    /**
     * Brings one organization's live subscription in line with its row (`stripeBillingWork`): the
     * seat quantity of its members, no live subscription while it is complimentary, and Stripe's
     * own changes at a trial or period end that no webhook reported. The loop never creates a
     * subscription: the owner starts every one through Checkout. Returns true when only that last
     * check ran: its row may still look due until Stripe acts, so the loop waits a backstop before
     * checking again.
     */
    async provision(row: StripeBillingWork) {
      if (!row.stripeCustomerId || !row.stripeSubscriptionId) return false;
      const seatsChanged = row.stripeSeats !== row.seats;
      if (row.complimentary) await stripe.cancel(row.stripeSubscriptionId);
      else if (seatsChanged)
        await stripe.setSeats({ subscriptionId: row.stripeSubscriptionId, seats: row.seats });
      await syncCustomer(row.stripeCustomerId);
      return !row.complimentary && !seatsChanged;
    },
    /**
     * An explicit purge cancels subscriptions at once. The customer stays, with
     * its invoices, as the financial record. Safe to run again.
     */
    async releaseBillingForPurge(this: void, organizationId: string, mode: PurgeMode = "explicit") {
      const row = await readOrganizationBilling(db, organizationId);
      if (!row?.stripeCustomerId) return;
      const live = (await stripe.subscriptions(row.stripeCustomerId)).filter((s) => !isEnded(s));
      // A webhook may still be in flight. Only an explicit deletion can cancel live billing.
      if (mode === "scheduled" && live.length)
        throw new Error("Stripe subscription is still live.");
      for (const subscription of live) await stripe.cancel(subscription.id);
    },
  };
}
export type StripeBillingWorkService = ReturnType<typeof createStripeBillingWork>;
