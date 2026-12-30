import { billingAccess } from "@substrate/contracts/billing";
import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  unmarkComplimentary,
} from "@substrate/database/trusted";

import {
  member,
  organization,
  organizationBilling,
  user,
} from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { effectClock } from "../../shared/test-support";
import { createStripeBillingLoop } from "./stripe-loop";
import { stripeBillingFixture } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

const f = setupDatabase();
const minute = 60_000;
const day = 24 * 60 * minute;
const accessHint = (organizationId: string) => ({
  audience: realtimeKeys.organization(organizationId),
  domain: "access" as const,
});

/** The billing fixture with an Effect test clock that starts at the real clock. */
async function running(fixture = stripeBillingFixture(f.db)) {
  let idle = Effect.void;
  const clock = await effectClock(Date.now(), () => idle);
  const loop = await clock.run(createStripeBillingLoop({ db: f.db, work: fixture.work }));
  idle = loop.idle;
  await clock.run(loop.idle);
  return {
    ...fixture,
    loop,
    clock: { ...clock, settle: () => clock.run(loop.idle) },
    stop: clock.stop,
  };
}

const row = async (organizationId = f.orgA) =>
  (await readOrganizationBilling(f.db, organizationId))!;

/**
 * Organization A after the owner's billing setup: its customer, the managed trialing subscription
 * that Checkout made for its 2 members, and the row synced as the webhook syncs it.
 */
async function setUp() {
  await ensureOrganizationBilling(f.db, f.orgA);
  const fixture = stripeBillingFixture(f.db);
  const customerId = await fixture.work.ensureCustomer(f.orgA, null);
  await fixture.stripe.client.checkout({
    customerId,
    organizationId: f.orgA,
    seats: 2,
    trialEnd: (await row()).trialEndsAt,
    returnURL: "https://api.example.test/desktop/open",
  });
  const subscription = fixture.stripe.completeCheckout(customerId);
  await fixture.work.syncCustomer(customerId);
  return { fixture, customerId, subscriptionId: subscription.id };
}

async function addMember(userId: string, organizationId = f.orgA) {
  await f.db.insert(user).values({ id: userId, name: userId, email: `${userId}@example.com` });
  await f.db
    .insert(member)
    .values({ id: `${userId}-member`, userId, organizationId, role: "member" });
}

test("a new organization runs its trial on its row alone: the loop creates no Stripe objects", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, loop, clock, stop } = await running();
  clock.runSync(loop.changed([accessHint(f.orgA)]));
  await clock.advance(15 * minute);
  await stop();
  expect(stripe.calls).toEqual([]);
  const trial = await row();
  expect(trial).toMatchObject({ stripeCustomerId: null, stripeSubscriptionId: null });
  expect(billingAccess(trial, new Date()).state).toBe("trial");
});

test("billing setup makes a managed subscription that trials until the row's trial end, for the members", async () => {
  const { fixture, customerId, subscriptionId } = await setUp();
  const subscription = fixture.stripe.subscriptions.get(subscriptionId)!;
  expect(subscription).toMatchObject({
    status: "trialing",
    seatItem: { quantity: 2 },
  });
  expect([...fixture.stripe.customers.values()]).toEqual([
    { organizationId: f.orgA, name: "A", email: "alice@example.com" },
  ]);
  // Stripe keeps whole seconds; the row follows Stripe's trial end.
  expect(await row()).toMatchObject({
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    subscriptionStatus: "trialing",
    stripeSeats: 2,
    trialEndsAt: subscription.trialEnd,
  });
});

test("sync follows the newest live seat subscription, keeping the first on a tie", async () => {
  const { fixture, customerId, subscriptionId } = await setUp();
  const { stripe, work } = fixture;
  const original = stripe.subscriptions.get(subscriptionId)!;
  const created = new Date(original.created.getTime() + minute);
  const input = { customerId, seats: 2, trialEnd: null, created };
  const live = stripe.addSubscription({ ...input, status: "active" });
  stripe.addSubscription({ ...input, status: "past_due" });
  const newer = { ...input, created: new Date(created.getTime() + minute) };
  const addon = stripe.addSubscription({ ...newer, status: "active" });
  stripe.update(addon.id, { seatItem: null });
  stripe.addSubscription({ ...newer, status: "incomplete" });
  await work.syncCustomer(customerId);
  expect((await row()).stripeSubscriptionId).toBe(live.id);
});

test("two billing setups at once share one customer", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, work } = stripeBillingFixture(f.db);
  const [first, second] = await Promise.all([
    work.ensureCustomer(f.orgA, null),
    work.ensureCustomer(f.orgA, null),
  ]);
  expect(stripe.callsOf("createCustomer").length).toBeGreaterThanOrEqual(2);
  expect(stripe.customers.size).toBe(1);
  expect([first, second]).toEqual([
    (await row()).stripeCustomerId!,
    (await row()).stripeCustomerId!,
  ]);
});

test.each([false, true])(
  "subscription sync has a bounded read budget (changing=%s)",
  async (changing) => {
    const { fixture, customerId, subscriptionId } = await setUp();
    const { stripe, work } = fixture;
    const read = stripe.client.subscriptions.bind(stripe.client);
    let reads = 0;
    stripe.client.subscriptions = (customer) => {
      reads++;
      if (changing) stripe.update(subscriptionId, { status: reads % 2 ? "active" : "past_due" });
      return read(customer);
    };
    const result = await work.syncCustomer(customerId).catch((error: Error) => error);
    if (changing) {
      if (!(result instanceof Error)) throw new Error("Expected a nonconverging sync to fail.");
      expect(result.message).toBe("Stripe kept changing while billing was synced.");
    } else expect(result).toBe(true);
    expect(reads).toBe(changing ? 4 : 2);
  },
);

test("seats follow membership, and a failed update is reconciled on the retry", async () => {
  const { fixture } = await setUp();
  const { stripe, loop, clock, stop } = await running(fixture);
  expect((await row()).stripeSeats).toBe(2);
  await addMember("carol");
  stripe.fail("setSeats");
  clock.runSync(loop.changed([accessHint(f.orgA)]));
  await clock.settle();
  expect((await row()).stripeSeats).toBe(2);
  await addMember("dave");
  await clock.advance(minute);
  expect(stripe.callsOf("setSeats").at(-1)?.input).toMatchObject({ seats: 4 });
  expect((await row()).stripeSeats).toBe(4);
  await f.db.delete(member).where(eq(member.userId, "dave"));
  clock.runSync(loop.changed([accessHint(f.orgA)]));
  await clock.settle();
  await stop();
  const [subscription] = stripe.subscriptions.values();
  expect(subscription!.seatItem?.quantity).toBe(3);
  expect((await row()).stripeSeats).toBe(3);
});

test("a full Stripe batch preserves the backoff of a retry on the next page", async () => {
  const { fixture } = await setUp();
  await addMember("carol");
  fixture.stripe.fail("setSeats", 2);
  const provision = fixture.work.provision.bind(fixture.work);
  fixture.work.provision = async (item) => item.organizationId !== f.orgA || provision(item);
  const { clock, stop } = await running(fixture);
  try {
    const ids = Array.from({ length: 50 }, (_, i) => `000-earlier-${i}`);
    await f.db.insert(organization).values(ids.map((id) => ({ id, name: id, slug: id })));
    await f.db.insert(organizationBilling).values(
      ids.map((organizationId) => ({
        organizationId,
        trialEndsAt: new Date(),
        complimentary: true,
        stripeCustomerId: `cus_${organizationId}`,
        stripeSubscriptionId: `sub_${organizationId}`,
        subscriptionStatus: "active" as const,
      })),
    );
    await clock.advance(minute + 1_000);
    expect(clock.pending()).toEqual([clock.now() + 2 * minute]);
  } finally {
    await stop();
  }
});

test("a failed seat retry stops when membership returns to the billed seat count", async () => {
  const { fixture } = await setUp();
  const { stripe, loop, clock, stop } = await running(fixture);
  try {
    await addMember("carol");
    stripe.fail("setSeats");
    clock.runSync(loop.changed([accessHint(f.orgA)]));
    await clock.settle();
    const attempts = stripe.callsOf("setSeats").length;
    await f.db.delete(member).where(eq(member.userId, "carol"));
    await clock.advance(minute);
    expect(stripe.callsOf("setSeats")).toHaveLength(attempts);
    expect(clock.pending()).toEqual([clock.now() + 15 * minute]);
  } finally {
    await stop();
  }
});

test("marking an organization complimentary cancels its live subscription", async () => {
  const { fixture } = await setUp();
  const { stripe, loop, clock, stop } = await running(fixture);
  const marked = await markComplimentary(f.db, f.orgA, { until: null, note: "Partner" });
  clock.runSync(loop.changed(marked.hints));
  await clock.settle();
  await stop();
  expect([...stripe.subscriptions.values()].map(({ status }) => status)).toEqual(["canceled"]);
  const stored = await row();
  expect(stored.subscriptionStatus).toBe("canceled");
  expect(billingAccess(stored, new Date()).state).toBe("complimentary");
});

test("unmarking starts a fresh trial on the row, and billing setup then gives it its own subscription", async () => {
  const { fixture, customerId, subscriptionId } = await setUp();
  const { stripe, loop, clock, stop } = await running(fixture);
  clock.runSync(
    loop.changed((await markComplimentary(f.db, f.orgA, { until: null, note: null })).hints),
  );
  await clock.settle();
  const unmarked = await unmarkComplimentary(f.db, f.orgA);
  clock.runSync(loop.changed(unmarked.hints));
  await clock.settle();
  await stop();
  const trial = await row();
  expect(trial).toMatchObject({ stripeSubscriptionId: subscriptionId, subscriptionStatus: null });
  expect(Math.abs(trial.trialEndsAt!.getTime() - (Date.now() + 14 * day))).toBeLessThan(5 * minute);
  expect([...stripe.subscriptions.values()].map(({ status }) => status)).toEqual(["canceled"]);
  expect(stripe.callsOf("checkout")).toHaveLength(1);
  await stripe.client.checkout({
    customerId,
    organizationId: f.orgA,
    seats: 2,
    trialEnd: trial.trialEndsAt,
    returnURL: "https://api.example.test/desktop/open",
  });
  const fresh = stripe.completeCheckout(customerId);
  await fixture.work.syncCustomer(customerId);
  expect(fresh.id).not.toBe(subscriptionId);
  expect(await row()).toMatchObject({
    stripeSubscriptionId: fresh.id,
    subscriptionStatus: "trialing",
  });
});

test.each([
  ["a trial end", "trialing", "paused", "locked"],
  ["a cancellation at the period end", "active", "canceled", "locked"],
  ["a renewal", "active", "active", "active"],
] as const)(
  "%s whose webhook never came is read from Stripe within an hour and a backstop",
  async (_case, stored, actual, expected) => {
    const { fixture, subscriptionId } = await setUp();
    const { stripe, loop, clock, stop } = await running(fixture);
    const ended = new Date(Math.floor((Date.now() - 2 * 60 * minute) / 1000) * 1000);
    await f.db
      .update(organizationBilling)
      .set({ subscriptionStatus: stored, trialEndsAt: ended, currentPeriodEnd: ended })
      .where(eq(organizationBilling.organizationId, f.orgA));
    const renewed = new Date(Math.floor((Date.now() + 28 * day) / 1000) * 1000);
    stripe.update(subscriptionId, {
      status: actual,
      trialEnd: ended,
      endedAt: actual === "canceled" ? ended : null,
      seatItem: { id: "si_seat", quantity: 2, currentPeriodEnd: renewed },
    });
    await clock.advance(15 * minute);
    const reconciled = await row();
    expect(reconciled.subscriptionStatus).toBe(actual);
    expect(billingAccess(reconciled, new Date()).state).toBe(expected);
    if (actual === "active") expect(reconciled.currentPeriodEnd).toEqual(renewed);
    const reads = stripe.callsOf("subscriptions").length;
    clock.runSync(loop.changed([accessHint(f.orgA)]));
    await clock.advance(15 * minute);
    await stop();
    expect(stripe.callsOf("subscriptions")).toHaveLength(reads);
  },
);

test("a row that still looks due after Stripe was read is read again only after a backstop", async () => {
  const { fixture, subscriptionId } = await setUp();
  const { stripe, loop, clock, stop } = await running(fixture);
  const ended = new Date(Math.floor((Date.now() - 2 * 60 * minute) / 1000) * 1000);
  stripe.update(subscriptionId, { trialEnd: ended });
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: ended })
    .where(eq(organizationBilling.organizationId, f.orgA));
  await clock.advance(15 * minute);
  const reads = stripe.callsOf("subscriptions").length;
  clock.runSync(loop.changed([accessHint(f.orgA)]));
  await clock.settle();
  expect(stripe.callsOf("subscriptions")).toHaveLength(reads);
  await clock.advance(15 * minute);
  await stop();
  expect(stripe.callsOf("subscriptions").length).toBeGreaterThan(reads);
});

test("an abandoned billing setup leaves the trial open until its end, then locked for 7 days", async () => {
  const trialEndsAt = new Date(Date.now() - day);
  await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt });
  const { stripe, stop } = await running();
  await stop();
  expect(stripe.calls).toEqual([]);
  expect(billingAccess(await row(), new Date(trialEndsAt.getTime() - minute)).state).toBe("trial");
  expect(billingAccess(await row(), new Date())).toMatchObject({
    state: "locked",
    deletionDueAt: new Date(trialEndsAt.getTime() + 7 * day),
  });
});

test("scheduled deletion leaves a newly active Stripe subscription intact before webhook sync", async () => {
  const { fixture, customerId } = await setUp();
  const { stripe, work } = fixture;
  const paid = stripe.addSubscription({ customerId, seats: 2, status: "active", trialEnd: null });
  await rejects(
    work.releaseBillingForPurge(f.orgA, "scheduled"),
    /Stripe subscription is still live/,
  );
  expect(stripe.callsOf("cancel")).toEqual([]);
  expect(stripe.subscriptions.get(paid.id)?.status).toBe("active");
});

test("releasing billing for a purge cancels live subscriptions and keeps the customer", async () => {
  const { fixture, customerId } = await setUp();
  const { stripe, work } = fixture;
  const old = stripe.addSubscription({
    customerId,
    seats: 2,
    status: "canceled",
    trialEnd: null,
  });
  await work.releaseBillingForPurge(f.orgA);
  await work.releaseBillingForPurge(f.orgA);
  expect(stripe.callsOf("cancel").map(({ input }) => input)).toEqual([
    (await row()).stripeSubscriptionId!,
  ]);
  expect(stripe.subscriptions.get(old.id)?.status).toBe("canceled");
  expect(stripe.customers.has(customerId)).toBe(true);
  expect([...stripe.subscriptions.values()].every(({ status }) => status === "canceled")).toBe(
    true,
  );
});
