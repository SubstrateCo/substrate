import type { SubscriptionStatus } from "@substrate/contracts/billing";
import type { Database } from "@substrate/database/trusted";

import { createStripeBilling } from "../../integrations/stripe/client";
import type { StripeBilling, StripeSeatSubscription } from "../../integrations/stripe/types";
import { StripeCheckoutPendingError } from "../../integrations/stripe/types";
import type { CommittedPublisher } from "../../shared/committed";
import { createStripeBillingWork } from "./stripe-billing";
import Stripe from "stripe";

const webhookSecret = "whsec_billing_test";
const day = 24 * 60 * 60_000;

type Method = Exclude<keyof StripeBilling, "event">;
type Call = { [M in Method]: { method: M; input: Parameters<StripeBilling[M]>[0] } }[Method];
/** The object a test webhook event carries: what billing reads of it. */
export interface EventObject {
  object: string;
  id?: string;
  customer?: string | null;
  payment_status?: string;
}

/** A subscription in the fake, with what Stripe reports of Managed Payments. */
type FakeSubscription = StripeSeatSubscription & { managed: boolean };

/**
 * An in-memory Stripe. Calls with the same idempotency key return the first call's object, as
 * Stripe does. `fail(method)` makes the next call of that method throw. Webhook signatures are
 * verified by the real adapter with `webhookSecret`, without network access. As in Stripe, a
 * subscription starts only through Checkout (`completeCheckout`), and Checkout's subscriptions
 * are managed by Stripe; there is no other way to create one.
 */
function fakeStripe() {
  let next = 0;
  const id = (prefix: string) => `${prefix}_${++next}`;
  const customers = new Map<
    string,
    { organizationId: string; name: string; email: string | null }
  >();
  const subscriptions = new Map<string, FakeSubscription>();
  const sessions = new Map<
    string,
    Parameters<StripeBilling["checkout"]>[0] & { status: "open" | "expired" | "complete" }
  >();
  const paidInvoices = new Map<string, number[]>();
  const keys = new Map<string, unknown>();
  const failures = new Map<Method, number>();
  const calls: Call[] = [];
  const holds: { reached: () => void; released: Promise<void> }[] = [];
  const verifier = createStripeBilling({
    secretKey: "sk_test_offline",
    webhookSecret,
    seatPriceId: "price_seat",
  });

  function call(entry: Call) {
    calls.push(entry);
    const failing = failures.get(entry.method) ?? 0;
    if (failing > 0) {
      failures.set(entry.method, failing - 1);
      throw new Error(`Stripe ${entry.method} failed.`);
    }
  }
  function once<T>(key: string, create: () => T): T {
    if (!keys.has(key)) keys.set(key, create());
    // SAFETY: each key is used by one method, which stored a value of its own result type.
    return keys.get(key) as T;
  }
  function update(subscriptionId: string, change: Partial<StripeSeatSubscription>) {
    const current = subscriptions.get(subscriptionId);
    if (!current) throw new Error(`No such subscription: ${subscriptionId}`);
    const updated = { ...current, ...change };
    subscriptions.set(subscriptionId, updated);
    return structuredClone(updated);
  }
  function seatSubscription(input: {
    customerId: string;
    seats: number;
    status: SubscriptionStatus;
    trialEnd: Date | null;
    created?: Date;
  }): FakeSubscription {
    const created = input.created ?? new Date();
    const subscription: FakeSubscription = {
      id: id("sub"),
      customerId: input.customerId,
      status: input.status,
      created,
      trialEnd: input.trialEnd,
      endedAt: null,
      cancelAtPeriodEnd: false,
      seatItem: {
        id: id("si"),
        quantity: input.seats,
        currentPeriodEnd: input.trialEnd ?? new Date(created.getTime() + 30 * day),
      },
      managed: true,
    };
    subscriptions.set(subscription.id, subscription);
    return subscription;
  }

  const client: StripeBilling = {
    async createCustomer(input, idempotencyKey) {
      call({ method: "createCustomer", input });
      return once(idempotencyKey, () => {
        const customerId = id("cus");
        customers.set(customerId, input);
        return customerId;
      });
    },
    async subscriptions(customerId) {
      call({ method: "subscriptions", input: customerId });
      const read = [...subscriptions.values()].flatMap((subscription) =>
        subscription.customerId === customerId ? [structuredClone(subscription)] : [],
      );
      const held = holds.shift();
      if (held) {
        held.reached();
        await held.released;
      }
      return read;
    },
    async setSeats(input) {
      call({ method: "setSeats", input });
      const current = subscriptions.get(input.subscriptionId)!;
      return update(input.subscriptionId, {
        seatItem: { ...current.seatItem!, quantity: input.seats },
      });
    },
    async cancel(subscriptionId) {
      call({ method: "cancel", input: subscriptionId });
      return update(subscriptionId, { status: "canceled", endedAt: new Date() });
    },
    async hasPaidInvoice(customerId) {
      call({ method: "hasPaidInvoice", input: customerId });
      return (paidInvoices.get(customerId) ?? []).some((amount) => amount > 0);
    },
    async checkout(input) {
      call({ method: "checkout", input });
      const latest = [...sessions.entries()]
        .filter(([, session]) => session.customerId === input.customerId)
        .at(-1);
      if (input.incompleteSubscriptionId) throw new StripeCheckoutPendingError();
      if (latest?.[1].status === "open") {
        const previous = latest[1];
        if (
          previous.seats === input.seats &&
          previous.trialEnd?.getTime() === input.trialEnd?.getTime()
        )
          return `https://checkout.stripe.com/c/pay/${latest[0]}`;
        previous.status = "expired";
      }
      // Yield after the read, so separate services can race on the same generation.
      await Promise.resolve();
      return once(`checkout-${input.customerId}-${latest?.[0] ?? "first"}`, () => {
        const sessionId = id("cs");
        sessions.set(sessionId, { ...input, status: "open" });
        return `https://checkout.stripe.com/c/pay/${sessionId}`;
      });
    },
    async portal(input) {
      call({ method: "portal", input });
      return `https://billing.stripe.com/p/session/${id("bps")}`;
    },
    event: (payload, signature) => verifier.event(payload, signature),
  };

  return {
    client,
    customers,
    subscriptions,
    calls,
    callsOf: <M extends Method>(method: M) =>
      calls.filter((entry): entry is Extract<Call, { method: M }> => entry.method === method),
    fail(method: Method, times = 1) {
      failures.set(method, times);
    },
    /**
     * Holds the next subscription list after it has read Stripe's state and before it answers, as
     * a slow response would. `reached` resolves once the read is taken; `release` answers it.
     */
    holdNextRead() {
      const reached = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      holds.push({ reached: reached.resolve, released: released.promise });
      return { reached: reached.promise, release: released.resolve };
    },
    /** Changes a subscription as Stripe would on its own (trial end, payment, cancellation). */
    update,
    /**
     * The owner completes the customer's open Checkout session: a managed subscription that trials
     * until the session's trial end (no card asked), or is active at once when it had none.
     */
    completeCheckout(customerId: string) {
      const session = [...sessions.values()].find(
        (entry) => entry.customerId === customerId && entry.status === "open",
      );
      if (!session) throw new Error(`No open Checkout session for ${customerId}`);
      session.status = "complete";
      return seatSubscription({
        customerId,
        seats: session.seats,
        status: session.trialEnd ? "trialing" : "active",
        // Stripe keeps whole seconds.
        trialEnd:
          session.trialEnd && new Date(Math.floor(session.trialEnd.getTime() / 1000) * 1000),
      });
    },
    sessions,
    /** A subscription Checkout made whose session the test does not need, such as a lost webhook's. */
    addSubscription: seatSubscription,
    payInvoice(customerId: string, amount: number) {
      paidInvoices.set(customerId, [...(paidInvoices.get(customerId) ?? []), amount]);
    },
  };
}

/** A webhook request body and its valid `Stripe-Signature` header. */
export async function signedEvent(type: string, object: EventObject) {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    data: { object },
  });
  const signature = await new Stripe("sk_test_offline").webhooks.generateTestHeaderStringAsync({
    payload,
    secret: webhookSecret,
  });
  return { payload, signature };
}

/** Records every committed write's hints, as the server's publisher would publish them. */
function recordingPublisher() {
  const hints: unknown[] = [];
  const publish: CommittedPublisher = async (committed) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  return { publish, hints };
}

export function stripeBillingFixture(db: Database) {
  const stripe = fakeStripe();
  const { publish, hints } = recordingPublisher();
  const work = createStripeBillingWork({ db, publish, stripe: stripe.client });
  return { stripe, work, publish, hints };
}
