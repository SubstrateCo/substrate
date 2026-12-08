import { createServiceResult } from "../../shared/service-result";
import { createStripeBilling, seatSubscription } from "./client";
import { expect, spyOn, test } from "bun:test";
import Stripe from "stripe";

const item = (id: string, price: string, quantity: number) => ({
  id,
  price: { id: price },
  quantity,
  current_period_end: 1_800_000_000,
});

function subscription(
  items: ReturnType<typeof item>[],
  change: Partial<Stripe.Subscription> = {},
): Stripe.Subscription {
  // SAFETY: seatSubscription reads only the fields set here; the rest of the object is unused.
  return {
    id: "sub_1",
    customer: { id: "cus_1" },
    status: "active",
    created: 1_700_000_000,
    trial_end: null,
    ended_at: null,
    cancel_at_period_end: false,
    cancel_at: null,
    items: { data: items },
    ...change,
  } as Stripe.Subscription;
}

test("the seat item is found by its price, wherever it is, and other items are ignored", () => {
  const read = seatSubscription(
    subscription([item("si_addon", "price_addon", 9), item("si_seat", "price_seat", 4)]),
    "price_seat",
  );
  expect(read).toMatchObject({
    customerId: "cus_1",
    seatItem: { id: "si_seat", quantity: 4, currentPeriodEnd: new Date(1_800_000_000_000) },
  });
  expect(
    seatSubscription(subscription([item("si_addon", "price_addon", 9)]), "price_seat").seatItem,
  ).toBeNull();
});

test("a scheduled end counts as canceling at the period end, in either billing mode", () => {
  const seats = [item("si_seat", "price_seat", 1)];
  expect(seatSubscription(subscription(seats), "price_seat").cancelAtPeriodEnd).toBe(false);
  expect(
    seatSubscription(subscription(seats, { cancel_at_period_end: true }), "price_seat")
      .cancelAtPeriodEnd,
  ).toBe(true);
  expect(
    seatSubscription(subscription(seats, { cancel_at: 1_800_000_000 }), "price_seat")
      .cancelAtPeriodEnd,
  ).toBe(true);
});

test("a failed Stripe request logs Stripe's code and message without customer data, and answers generically", async () => {
  // A configuration error as Stripe reports it, echoing the customer's email and card details.
  const rejection = new Stripe.errors.StripeInvalidRequestError({
    type: "invalid_request_error",
    code: "parameter_missing",
    message:
      "Invalid line_items[0]: the product tax code is missing. Customer jane.doe@example.com, card 4242 4242 4242 4242.",
    statusCode: 400,
    requestId: "req_sandbox",
    // SAFETY: an error payload carries only part of the payment method; nothing reads it here.
    payment_method: {
      billing_details: { email: "jane.doe@example.com", name: "Jane Doe" },
    } as Stripe.PaymentMethod,
  });
  const sdk = new Stripe("sk_test_offline");
  spyOn(sdk.checkout.sessions, "list").mockResolvedValue(
    // SAFETY: the adapter reads only the listed sessions, and there are none.
    { data: [] } as never,
  );
  spyOn(sdk.checkout.sessions, "create").mockRejectedValue(rejection);
  const logs: unknown[][] = [];
  const stripe = createStripeBilling(
    { secretKey: "sk_test_offline", webhookSecret: "whsec_offline", seatPriceId: "price_seat" },
    sdk,
    (...entry) => logs.push(entry),
  );
  const result = await createServiceResult(() => undefined)(() =>
    stripe.checkout({
      customerId: "cus_1",
      organizationId: "org_1",
      seats: 2,
      trialEnd: null,
      returnURL: "https://api.example.test/desktop/open",
    }),
  );

  expect(logs).toEqual([
    [
      "Stripe request failed",
      {
        operation: "checkout.sessions.create",
        type: "invalid_request_error",
        code: "parameter_missing",
        status: 400,
        requestId: "req_sandbox",
        message:
          "[req_sandbox] Invalid line_items[0]: the product tax code is missing. Customer [email], card [number].",
      },
    ],
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/jane|4242/i);
  // The client gets the generic failure, never Stripe's message.
  expect(result).toEqual({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "The operation is unavailable. Please try again." },
  });
});

/** The adapter on an SDK whose Checkout calls are recorded. */
function recordedCheckout(open: string[] = []) {
  const sdk = new Stripe("sk_test_offline");
  const created = spyOn(sdk.checkout.sessions, "create").mockResolvedValue(
    // SAFETY: the adapter reads only the session's URL.
    {
      url: "https://checkout.stripe.com/c/pay/cs_test_new",
    } as Stripe.Response<Stripe.Checkout.Session>,
  );
  const listed = spyOn(sdk.checkout.sessions, "list").mockResolvedValue(
    // SAFETY: the adapter reads only the listed sessions' ids.
    { data: open.map((id) => ({ id })) } as never,
  );
  const expired = spyOn(sdk.checkout.sessions, "expire").mockResolvedValue(
    // SAFETY: the adapter does not read the expired session.
    {} as Stripe.Response<Stripe.Checkout.Session>,
  );
  const stripe = createStripeBilling(
    { secretKey: "sk_test_offline", webhookSecret: "whsec_offline", seatPriceId: "price_seat" },
    sdk,
  );
  return { stripe, created, listed, expired };
}
const checkoutInput = {
  customerId: "cus_1",
  organizationId: "org_1",
  seats: 3,
  returnURL: "https://api.example.test/desktop/open?path=%2Fbilling-locked",
};

test("billing setup is a managed Checkout that asks for no card and trials until our trial end, then pauses", async () => {
  const { stripe, created } = recordedCheckout();
  const trialEnd = new Date(1_800_000_000_000);
  expect(await stripe.checkout({ ...checkoutInput, trialEnd })).toBe(
    "https://checkout.stripe.com/c/pay/cs_test_new",
  );
  expect(created.mock.calls[0]?.[0]).toEqual({
    mode: "subscription",
    customer: "cus_1",
    client_reference_id: "org_1",
    line_items: [{ price: "price_seat", quantity: 3 }],
    managed_payments: { enabled: true },
    payment_method_collection: "if_required",
    subscription_data: {
      metadata: { organization_id: "org_1" },
      trial_end: 1_800_000_000,
      trial_settings: { end_behavior: { missing_payment_method: "pause" } },
    },
    metadata: { organization_id: "org_1" },
    success_url: checkoutInput.returnURL,
    cancel_url: checkoutInput.returnURL,
  });
});

test("without a trial, Checkout is managed too and collects a card", async () => {
  const { stripe, created } = recordedCheckout();
  await stripe.checkout({ ...checkoutInput, trialEnd: null });
  const params = created.mock.calls[0]?.[0];
  expect(params).toMatchObject({
    managed_payments: { enabled: true },
    subscription_data: { metadata: { organization_id: "org_1" } },
  });
  expect(params).not.toHaveProperty("payment_method_collection");
  expect(params?.subscription_data).not.toHaveProperty("trial_end");
});

test("a new Checkout expires the customer's open ones first, so two cannot both start a subscription", async () => {
  const { stripe, listed, expired, created } = recordedCheckout(["cs_open_1", "cs_open_2"]);
  await stripe.checkout({ ...checkoutInput, trialEnd: null });
  expect(listed.mock.calls[0]?.[0]).toMatchObject({ customer: "cus_1", status: "open" });
  expect(expired.mock.calls.map(([id]) => id)).toEqual(["cs_open_1", "cs_open_2"]);
  expect(expired.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    created.mock.invocationCallOrder[0]!,
  );
});

test("an unknown subscription status is not guessed", () => {
  expect(() => seatSubscription(subscription([], { status: "frozen" }), "price_seat")).toThrow(
    "Unknown Stripe subscription status",
  );
});
