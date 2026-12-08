import {
  billingReturnPath,
  billingTrialDays,
  type BillingSessionView,
  type SubscriptionStatus,
} from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import { billedSeats, readOrganizationBilling, type Database } from "@substrate/database/trusted";

import {
  StripeSignatureError,
  type StripeBilling,
  type StripeBillingEvent,
} from "../../integrations/stripe/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { StripeBillingWorkService } from "./stripe-billing";

/** Subscriptions the customer portal can manage: add a card, resume after a trial, cancel. */
const portalStatuses: readonly SubscriptionStatus[] = [
  "trialing",
  "paused",
  "active",
  "past_due",
  "unpaid",
];

/**
 * Which Stripe page the owner gets. A subscription that can continue goes to the customer portal,
 * where a paused trial resumes once a card is added. None, or one that ended (a canceled
 * subscription cannot be resumed), goes to Checkout, which starts a new subscription.
 */
function paymentFlow(status: SubscriptionStatus | null): BillingSessionView["kind"] {
  return status && portalStatuses.includes(status) ? "portal" : "checkout";
}

/**
 * Stripe requires a Checkout trial to end at least 48 hours after the session is created; the
 * extra hour keeps a session opened just before that line from being refused.
 */
const checkoutTrialLeadMs = 49 * 60 * 60_000;

/**
 * The trial a new subscription gets. The first subscription of the row's trial (billing setup)
 * trials for the rest of it and asks for no card. One after a subscription that ended during or
 * after this trial gets none, and neither does one with too little or none of the trial left:
 * Checkout collects a card and charges now. Un-marking a complimentary organization starts a
 * fresh trial after its old subscription ended, so its setup trials again.
 */
function checkoutTrialEnd(
  row: { trialEndsAt: Date | null; subscriptionEndedAt: Date | null },
  now: Date,
) {
  const { trialEndsAt, subscriptionEndedAt } = row;
  if (!trialEndsAt || trialEndsAt.getTime() - now.getTime() < checkoutTrialLeadMs) return null;
  const trialStart = trialEndsAt.getTime() - billingTrialDays * 24 * 60 * 60_000;
  return subscriptionEndedAt && subscriptionEndedAt.getTime() >= trialStart ? null : trialEndsAt;
}

/** The events that can change an organization's billing. Each one re-reads the customer. */
const billingEvents = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
]);

/**
 * Billing for the active workspace. Its routes use `scopes.billing`, so they work while the
 * workspace is locked. Without Stripe configuration, the payment routes fail as expected and every
 * organization keeps its local trial.
 */
export function createBillingService(deps: {
  db: Database;
  apiURL: string;
  stripe?: { client: StripeBilling; work: StripeBillingWorkService };
}) {
  function requireStripe() {
    if (!deps.stripe) throw new ServiceError("CONFLICT", "Payments are not set up on this server.");
    return deps.stripe;
  }

  return {
    /** The workspace's billing state for any member, and whether the caller may pay. */
    view(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.billing.view());
    },

    /** A Stripe Checkout or customer portal page. Only the organization's owner may open one. */
    openSession(scope: WorkspaceScope) {
      return serviceResult(async (): Promise<BillingSessionView> => {
        const view = await scope.repositories.billing.view();
        if (!view.owner)
          throw new ServiceError("FORBIDDEN", "Only the workspace owner can manage billing.");
        const { client, work } = requireStripe();
        if (view.state === "complimentary")
          throw new ServiceError(
            "CONFLICT",
            "This workspace is complimentary; it has nothing to pay.",
          );
        const before = await readOrganizationBilling(deps.db, scope.organizationId);
        if (!before) throw new Error("The organization has no billing row.");
        // A payment or resume whose webhook never came shows here, before a second subscription.
        if (before.stripeCustomerId) await work.syncCustomer(before.stripeCustomerId);
        const row = before.stripeCustomerId
          ? await readOrganizationBilling(deps.db, scope.organizationId)
          : before;
        if (!row) throw new Error("The organization has no billing row.");
        const returnURL = desktopHandoffURL(billingReturnPath, deps.apiURL);
        const kind = paymentFlow(row.subscriptionStatus);
        if (kind === "portal")
          return {
            kind,
            url: await client.portal({ customerId: row.stripeCustomerId!, returnURL }),
          };
        const customerId = await work.ensureCustomer(scope.organizationId, row.stripeCustomerId);
        const url = await client.checkout({
          customerId,
          organizationId: scope.organizationId,
          seats: await billedSeats(deps.db, scope.organizationId),
          trialEnd: checkoutTrialEnd(row, new Date()),
          returnURL,
        });
        return { kind, url };
      });
    },

    /**
     * A Stripe webhook. The signature is checked on the raw body. A billing event only names the
     * customer; the organization's row is then read again from Stripe, so duplicate and late events
     * change nothing. A failure answers 500, and Stripe sends the event again.
     */
    webhook(payload: string, signature: string) {
      return serviceResult(async () => {
        if (!deps.stripe)
          throw new ServiceError("NOT_FOUND", "Stripe is not set up on this server.");
        const { client, work } = deps.stripe;
        let event: StripeBillingEvent;
        try {
          event = await client.event(payload, signature);
        } catch (error) {
          if (error instanceof StripeSignatureError)
            throw new ServiceError("INVALID_INPUT", "Invalid Stripe signature.");
          throw error;
        }
        if (!billingEvents.has(event.type) || !event.customerId) return { synced: false };
        return { synced: await work.syncCustomer(event.customerId) };
      });
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
