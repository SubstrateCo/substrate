import { seatSubscription } from "./client";
import { expect, test } from "bun:test";
import type Stripe from "stripe";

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

test("an unknown subscription status is not guessed", () => {
  expect(() => seatSubscription(subscription([], { status: "frozen" }), "price_seat")).toThrow(
    "Unknown Stripe subscription status",
  );
});
