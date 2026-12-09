import type { SubscriptionStatus } from "@substrate/contracts/billing";

/**
 * A Stripe subscription as billing reads it. Only the seat item, found by the configured seat
 * price, counts; other items (add-ons, usage) are ignored here.
 */
export interface StripeSeatSubscription {
  id: string;
  customerId: string;
  status: SubscriptionStatus;
  created: Date;
  trialEnd: Date | null;
  endedAt: Date | null;
  /** True when the subscription ends at the end of its period or at a set date. */
  cancelAtPeriodEnd: boolean;
  /** Null when the subscription has no seat item. */
  seatItem: { id: string; quantity: number; currentPeriodEnd: Date } | null;
}

/** A verified Stripe event, reduced to what billing needs: which customer it is about. */
export interface StripeBillingEvent {
  id: string;
  type: string;
  customerId: string | null;
}

/** Thrown when a webhook's signature does not verify. */
export class StripeSignatureError extends Error {
  constructor() {
    super("The Stripe signature does not verify.");
    this.name = "StripeSignatureError";
  }
}

/** The existing Checkout or its payment is changing; retry after Stripe finishes. */
export class StripeCheckoutPendingError extends Error {}

/**
 * The Stripe calls billing makes. The SDK adapter (`client.ts`) implements it; tests use a fake.
 * Calls that create objects take an idempotency key, so a retry returns the same object.
 */
export interface StripeBilling {
  createCustomer(
    input: { organizationId: string; name: string; email: string | null },
    idempotencyKey: string,
  ): Promise<string>;
  /** Every subscription of the customer, in any status. */
  subscriptions(customerId: string): Promise<StripeSeatSubscription[]>;
  /** Sets the seat item's quantity with prorations, or adds the seat item when it is missing. */
  setSeats(input: { subscriptionId: string; seats: number }): Promise<StripeSeatSubscription>;
  /** Cancels at once, without a final invoice or prorations. */
  cancel(subscriptionId: string): Promise<StripeSeatSubscription>;
  /** Whether the customer ever paid an invoice with an amount above zero. */
  hasPaidInvoice(customerId: string): Promise<boolean>;
  /**
   * A Checkout Session URL that starts a new seat subscription, managed by Stripe as merchant of
   * record. With `trialEnd`, it asks for no card and the subscription trials until then and pauses
   * if no card was added; without, it collects a card and charges now. Reuses an applicable open
   * session. A successor is idempotent against the previous Stripe session's durable ID.
   */
  checkout(input: {
    customerId: string;
    organizationId: string;
    seats: number;
    trialEnd: Date | null;
    returnURL: string;
    /** Recover this subscription's original Checkout; never create another while it is incomplete. */
    incompleteSubscriptionId?: string;
  }): Promise<string>;
  /** A customer portal session URL. */
  portal(input: { customerId: string; returnURL: string }): Promise<string>;
  /** Verifies a webhook's signature on its raw body. Throws `StripeSignatureError` when it fails. */
  event(payload: string, signature: string): Promise<StripeBillingEvent>;
}
