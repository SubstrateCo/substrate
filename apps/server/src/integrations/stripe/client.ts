import {
  endedSubscriptionStatuses,
  subscriptionStatuses,
  type SubscriptionStatus,
} from "@substrate/contracts/billing";

import {
  StripeSignatureError,
  StripeCheckoutPendingError,
  type StripeBilling,
  type StripeBillingEvent,
  type StripeSeatSubscription,
} from "./types";
import { Effect, Option, Stream } from "effect";
import { createHash } from "node:crypto";
import Stripe from "stripe";
import { z } from "zod";

/**
 * The Stripe API version this code was written against. The SDK's types follow its own version,
 * so change both together: read Stripe's changelog for every version between them first.
 */
const stripeApiVersion = "2026-11-18.endive";
const ended = new Set<string>(endedSubscriptionStatuses);

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** The licensed per-member monthly price of the seat item. */
  seatPriceId: string;
  portalConfigurationId?: string;
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const fromSeconds = (value: number | null) => (value === null ? null : new Date(value * 1000));
const initialInvoice = z.object({
  billing_reason: z.literal("subscription_create"),
  status: z.string().nullable(),
});
/** A Stripe reference: an ID, or the expanded object. */
const reference = z.union([z.string(), z.object({ id: z.string() }).transform(({ id }) => id)]);
/** What a billing event's object says about its customer. */
const eventObject = z.object({
  object: z.string(),
  id: z.string().optional(),
  customer: reference.nullish(),
});

function subscriptionStatus(status: string): SubscriptionStatus {
  const known = subscriptionStatuses.find((value) => value === status);
  if (!known) throw new Error(`Unknown Stripe subscription status: ${status}`);
  return known;
}

/** Reads a Stripe subscription. Only the item with the seat price counts. */
export function seatSubscription(
  subscription: Stripe.Subscription,
  seatPriceId: string,
): StripeSeatSubscription {
  const customer = reference.safeParse(subscription.customer);
  if (!customer.success) throw new Error("Invalid Stripe subscription customer.");
  const item = subscription.items.data.find((entry) => entry.price.id === seatPriceId);
  const invoice = initialInvoice.safeParse(subscription.latest_invoice);
  // Delayed payment methods can report active before their first invoice is paid.
  const initialPaymentPending =
    (subscription.status === "active" ||
      subscription.status === "past_due" ||
      subscription.status === "unpaid") &&
    invoice.success &&
    invoice.data.status !== "paid";
  return {
    id: subscription.id,
    customerId: customer.data,
    status: initialPaymentPending ? "incomplete" : subscriptionStatus(subscription.status),
    created: new Date(subscription.created * 1000),
    trialEnd: fromSeconds(subscription.trial_end),
    endedAt: fromSeconds(subscription.ended_at),
    // Flexible billing mode reports a scheduled end as `cancel_at`, classic as the flag.
    cancelAtPeriodEnd: subscription.cancel_at_period_end || subscription.cancel_at !== null,
    seatItem: item
      ? {
          id: item.id,
          quantity: item.quantity ?? 0,
          currentPeriodEnd: new Date(item.current_period_end * 1000),
        }
      : null,
  };
}

/** The customer a billing event is about, from the object it carries; null when it names none. */
function eventCustomer(event: Stripe.Event): string | null {
  const parsed = eventObject.safeParse(event.data.object);
  if (!parsed.success) return null;
  if (parsed.data.object === "customer") return parsed.data.id ?? null;
  return parsed.data.customer ?? null;
}

/** Text that can identify a customer or grant access, should Stripe echo it in a message. */
const sensitive = [
  [/https:\/\/(?:checkout|billing)\.stripe\.com\/[^\s'"<>]+/g, "[Stripe page]"],
  [/\b(?:pi|seti)_\w+_secret_\w+\b/g, "[client secret]"],
  [/\bcs_(?:test|live)_\w+\b/g, "[Checkout session]"],
  [/[^\s@'"<>(),;:]+@[^\s@'"<>(),;:]+\.[^\s@'"<>(),;:]+/g, "[email]"],
  [/\b(?:[rsp]k|whsec)_\w+/g, "[key]"],
  [/\b\d(?:[ -]?\d){11,18}\b/g, "[number]"],
] as const;

/**
 * What the log keeps of a failed Stripe request: enough to tell a misconfiguration from an outage
 * (Stripe's error type, code, HTTP status, request id and message), and nothing that identifies a
 * customer. The message is Stripe's own; emails, keys and card-like numbers in it are masked.
 */
export function stripeFailure(operation: string, error: Stripe.errors.StripeError) {
  return {
    operation,
    // Stripe's own error type (`invalid_request_error`); the SDK's class name otherwise.
    type: error.rawType ?? error.type,
    code: error.code ?? null,
    status: error.statusCode ?? null,
    requestId: error.requestId ?? null,
    message: sensitive.reduce(
      (text, [pattern, mask]) => text.replace(pattern, mask),
      error.message,
    ),
  };
}

/**
 * Billing's Stripe calls through the official SDK, pinned to `stripeApiVersion`. A failed Stripe
 * request is logged here with `stripeFailure` and thrown on unchanged, so callers answer with their
 * usual generic failure and Stripe's message never reaches a client.
 */
export function createStripeBilling(
  config: StripeConfig,
  client?: Stripe,
  log: (message: string, failure: ReturnType<typeof stripeFailure>) => void = console.error,
): StripeBilling {
  const stripe =
    client ??
    new Stripe(config.secretKey, {
      apiVersion: stripeApiVersion,
      maxNetworkRetries: 2,
      timeout: 20_000,
    });
  async function attempt<T>(operation: string, request: () => Promise<T>) {
    try {
      return await request();
    } catch (error) {
      if (error instanceof Stripe.errors.StripeError)
        log("Stripe request failed", stripeFailure(operation, error));
      throw error;
    }
  }
  function history<T extends { id: string }>(
    operation: string,
    request: (startingAfter?: string) => Promise<{ data: T[]; has_more: boolean }>,
  ) {
    const seen = new Set<string>();
    return Stream.paginate<string | undefined, T, unknown>(
      undefined,
      Effect.fnUntraced(function* (startingAfter: string | undefined) {
        if (startingAfter !== undefined) {
          if (!startingAfter)
            return yield* Effect.fail(new Error("Stripe history has no continuation cursor."));
          if (seen.has(startingAfter))
            return yield* Effect.fail(new Error("Stripe history repeated a cursor."));
          seen.add(startingAfter);
        }
        const page = yield* Effect.tryPromise({
          try: () => attempt(operation, () => request(startingAfter)),
          catch: (error) => error,
        });
        // Validate the cursor only if the caller needs another page.
        const next = page.has_more ? Option.some(page.data.at(-1)?.id ?? "") : Option.none();
        return [page.data, next] as const;
      }),
    ).pipe(Stream.toAsyncIterable);
  }
  const read = (subscription: Stripe.Subscription) =>
    seatSubscription(subscription, config.seatPriceId);
  const metadata = (organizationId: string) => ({ organization_id: organizationId });

  return {
    async createCustomer(input, idempotencyKey) {
      const params: Stripe.CustomerCreateParams = {
        name: input.name,
        metadata: metadata(input.organizationId),
      };
      if (input.email) params.email = input.email;
      const customer = await attempt("customers.create", () =>
        stripe.customers.create(params, { idempotencyKey }),
      );
      return customer.id;
    },
    async subscriptions(customerId) {
      const subscriptions: StripeSeatSubscription[] = [];
      for await (const subscription of history("subscriptions.list", (starting_after) =>
        stripe.subscriptions.list({
          customer: customerId,
          status: "all",
          limit: 100,
          expand: ["data.latest_invoice"],
          ...(starting_after && { starting_after }),
        }),
      ))
        subscriptions.push(read(subscription));
      return subscriptions;
    },
    async setSeats({ subscriptionId, seats }) {
      const current = read(
        await attempt("subscriptions.retrieve", () =>
          stripe.subscriptions.retrieve(subscriptionId),
        ),
      );
      const subscription = await attempt("subscriptions.update", () =>
        stripe.subscriptions.update(subscriptionId, {
          items: [
            current.seatItem
              ? { id: current.seatItem.id, quantity: seats }
              : { price: config.seatPriceId, quantity: seats },
          ],
          proration_behavior: "create_prorations",
        }),
      );
      return read(subscription);
    },
    async cancel(subscriptionId) {
      return read(
        await attempt("subscriptions.cancel", () =>
          stripe.subscriptions.cancel(subscriptionId, { invoice_now: false, prorate: false }),
        ),
      );
    },
    async hasPaidInvoice(customerId) {
      for await (const invoice of history("invoices.list", (starting_after) =>
        stripe.invoices.list({
          customer: customerId,
          status: "paid",
          limit: 100,
          ...(starting_after && { starting_after }),
        }),
      ))
        if (invoice.amount_paid > 0) return true;
      return false;
    },
    async checkout(input) {
      // Stripe orders this list newest first. Its last actual session is the durable generation
      // of the next attempt, including after cancellation, expiration, or a process crash.
      let latest: Stripe.Checkout.Session | undefined;
      for await (const session of history("checkout.sessions.list", (starting_after) =>
        stripe.checkout.sessions.list({
          customer: input.customerId,
          ...(input.incompleteSubscriptionId && { subscription: input.incompleteSubscriptionId }),
          limit: 100,
          ...(starting_after && { starting_after }),
        }),
      )) {
        if (
          session.mode === "subscription" &&
          session.metadata?.organization_id === input.organizationId
        ) {
          latest = session;
          break;
        }
      }
      if (input.incompleteSubscriptionId) {
        if (latest?.status === "open" && latest.url) return latest.url;
        throw new StripeCheckoutPendingError();
      }
      const fingerprint = createHash("sha256")
        .update(
          JSON.stringify([
            config.seatPriceId,
            input.seats,
            input.trialEnd && seconds(input.trialEnd),
            input.returnURL,
          ]),
        )
        .digest("hex");
      if (latest?.status === "open") {
        if (latest.metadata?.setup_fingerprint === fingerprint && latest.url) return latest.url;
        try {
          await attempt("checkout.sessions.expire", () =>
            stripe.checkout.sessions.expire(latest.id),
          );
        } catch (error) {
          if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
          const current = await attempt("checkout.sessions.retrieve", () =>
            stripe.checkout.sessions.retrieve(latest.id),
          );
          if (current.status !== "expired") throw new StripeCheckoutPendingError();
        }
      }
      for await (const subscription of history("subscriptions.list", (starting_after) =>
        stripe.subscriptions.list({
          customer: input.customerId,
          status: "all",
          limit: 100,
          ...(starting_after && { starting_after }),
        }),
      ))
        if (!ended.has(subscription.status)) throw new StripeCheckoutPendingError();
      // Every subscription is managed: Stripe is the merchant of record, also where the account's
      // default would leave it off.
      const trial = input.trialEnd && {
        trial_end: seconds(input.trialEnd),
        trial_settings: { end_behavior: { missing_payment_method: "pause" as const } },
      };
      const session = await attempt("checkout.sessions.create", () =>
        stripe.checkout.sessions.create(
          {
            mode: "subscription",
            integration_identifier: "substrate-billing-ktwjprmc",
            customer: input.customerId,
            client_reference_id: input.organizationId,
            line_items: [{ price: config.seatPriceId, quantity: input.seats }],
            managed_payments: { enabled: true },
            ...(trial && { payment_method_collection: "if_required" as const }),
            subscription_data: { metadata: metadata(input.organizationId), ...trial },
            metadata: { ...metadata(input.organizationId), setup_fingerprint: fingerprint },
            success_url: input.returnURL,
            cancel_url: input.returnURL,
          },
          { idempotencyKey: `substrate-checkout-${input.customerId}-${latest?.id ?? "first"}` },
        ),
      );
      if (session.status !== "open" || !session.url) throw new StripeCheckoutPendingError();
      return session.url;
    },
    async portal(input) {
      const session = await attempt("billingPortal.sessions.create", () =>
        stripe.billingPortal.sessions.create({
          customer: input.customerId,
          return_url: input.returnURL,
          ...(config.portalConfigurationId && { configuration: config.portalConfigurationId }),
        }),
      );
      return session.url;
    },
    async event(payload, signature): Promise<StripeBillingEvent> {
      let event: Stripe.Event;
      try {
        event = await stripe.webhooks.constructEventAsync(payload, signature, config.webhookSecret);
      } catch (error) {
        if (
          error instanceof Stripe.errors.StripeSignatureVerificationError ||
          error instanceof SyntaxError
        )
          throw new StripeSignatureError();
        throw error;
      }
      return { id: event.id, type: event.type, customerId: eventCustomer(event) };
    },
  };
}
