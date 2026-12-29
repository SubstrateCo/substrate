import {
  billingAccess,
  billingReturnPath,
  canManageBilling,
  type BillingSessionView,
  type BillingState,
  type SubscriptionStatus,
} from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";

import {
  StripeSignatureError,
  StripeCheckoutPendingError,
  type StripeBilling,
  type StripeBillingEvent,
} from "../../integrations/stripe/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { StripeBillingWorkService } from "./stripe-billing";

const portalStatuses = new Set<SubscriptionStatus | null>([
  "trialing",
  "paused",
  "active",
  "past_due",
  "unpaid",
]);

/**
 * Stripe requires a Checkout trial to end at least 48 hours after the session is created; the
 * extra hour keeps a session opened just before that line from being refused.
 */
const checkoutTrialLeadMs = 49 * 60 * 60_000;

/**
 * A row without a subscription status offers the rest of its trial, including after the explicit
 * complimentary reset. A canceled subscription gets no new trial. Neither does a row with too
 * little trial time left: Checkout then collects a card and charges now.
 */
function checkoutTrialEnd(
  row: { trialEndsAt: Date | null; subscriptionStatus: SubscriptionStatus | null },
  now: Date,
) {
  const { trialEndsAt } = row;
  if (!trialEndsAt || trialEndsAt.getTime() - now.getTime() < checkoutTrialLeadMs) return null;
  return row.subscriptionStatus === null ? trialEndsAt : null;
}

/** The events that can change an organization's billing. Each one re-reads the customer. */
const billingEvents = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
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
  apiURL: string;
  stripe?: { client: StripeBilling; work: StripeBillingWorkService };
}) {
  return {
    /** A Stripe Checkout or customer portal page. Only the organization's owner may open one. */
    openSession(scope: WorkspaceScope) {
      return serviceResult(async (): Promise<BillingSessionView> => {
        function requireOwner(owner: boolean): asserts owner {
          if (!owner)
            throw new ServiceError("FORBIDDEN", "Only the workspace owner can manage billing.");
        }
        const initial = await scope.repositories.billing.payment("open");
        if (!initial) throw new Error("The organization has no billing row.");
        requireOwner(initial !== "forbidden");
        if (!deps.stripe)
          throw new ServiceError("CONFLICT", "Payments are not set up on this server.");
        const { client, work } = deps.stripe;
        const requireEligible = (state: BillingState) => {
          if (!canManageBilling({ owner: true, state }))
            throw new ServiceError(
              "CONFLICT",
              "This workspace is complimentary; it has nothing to pay.",
            );
        };
        requireEligible(billingAccess(initial, new Date()).state);
        const { organizationId } = scope;
        const syncBilling = async (customerId: string) => {
          await work.syncCustomer(customerId);
          const billing = await scope.repositories.billing.payment("refresh");
          requireOwner(billing !== "forbidden");
          if (billing) requireEligible(billingAccess(billing, new Date()).state);
          return billing;
        };
        const row = initial.stripeCustomerId
          ? await syncBilling(initial.stripeCustomerId)
          : initial;
        if (!row) throw new Error("The organization has no billing row.");
        const returnURL = desktopHandoffURL(billingReturnPath, deps.apiURL);
        const portal = async (customerId: string): Promise<BillingSessionView> => ({
          kind: "portal",
          url: await client.portal({ customerId, returnURL }),
        });
        if (portalStatuses.has(row.subscriptionStatus)) return portal(row.stripeCustomerId!);
        const customerId = await work.ensureCustomer(organizationId, row.stripeCustomerId);
        const view = await scope.repositories.billing.view();
        requireOwner(view.owner);
        requireEligible(view.state);
        try {
          const url = await client.checkout({
            customerId,
            organizationId,
            seats: view.seats,
            trialEnd: checkoutTrialEnd(row, new Date()),
            returnURL,
            ...(row.subscriptionStatus === "incomplete" && {
              incompleteSubscriptionId: row.stripeSubscriptionId!,
            }),
          });
          return { kind: "checkout", url };
        } catch (error) {
          if (!(error instanceof StripeCheckoutPendingError)) throw error;
          const refreshed = await syncBilling(customerId);
          if (refreshed && portalStatuses.has(refreshed.subscriptionStatus))
            return portal(customerId);
          throw new ServiceError("CONFLICT", "Billing setup is changing. Please try again.");
        }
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
