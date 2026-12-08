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

test("an unknown subscription status is not guessed", () => {
  expect(() => seatSubscription(subscription([], { status: "frozen" }), "price_seat")).toThrow(
    "Unknown Stripe subscription status",
  );
});
