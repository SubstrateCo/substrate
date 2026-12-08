import { billingAccess } from "@substrate/contracts/billing";
import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  stripeBillingWork,
  unmarkComplimentary,
} from "@substrate/database/trusted";

import { member, organizationBilling, user } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { fakeTimers } from "../../shared/test-support";
import { createStripeBillingLoop } from "./stripe-loop";
import { stripeBillingFixture } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const minute = 60_000;
const day = 24 * 60 * minute;
const accessHint = (organizationId: string) => ({
  audience: realtimeKeys.organization(organizationId),
  domain: "access" as const,
});

/** The billing fixture with a running loop on fake timers that start at the real clock. */
async function running() {
  const fixture = stripeBillingFixture(f.db);
  let loop: ReturnType<typeof createStripeBillingLoop> | undefined;
  const clock = fakeTimers(Date.now(), () => loop!.idle());
  loop = createStripeBillingLoop({ db: f.db, work: fixture.work, timers: clock.timers });
  const stop = loop.start();
  await clock.settle();
  return { ...fixture, loop, clock, stop };
}

const row = async (organizationId = f.orgA) =>
  (await readOrganizationBilling(f.db, organizationId))!;

async function addMember(userId: string, organizationId = f.orgA) {
  await f.db.insert(user).values({ id: userId, name: userId, email: `${userId}@example.com` });
  await f.db
    .insert(member)
    .values({ id: `${userId}-member`, userId, organizationId, role: "member" });
}

test("a new organization gets one customer and one trialing subscription for its members, ending with its trial", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { trialEndsAt } = await row();
  const { stripe, stop } = await running();
  await stop();
  expect([...stripe.customers.values()]).toEqual([
    { organizationId: f.orgA, name: "A", email: "alice@example.com" },
  ]);
  const [subscription, ...others] = stripe.subscriptions.values();
  expect(others).toEqual([]);
  expect(subscription).toMatchObject({ status: "trialing", seatItem: { quantity: 2 } });
  // Stripe keeps whole seconds; the row follows Stripe's trial end.
  expect(trialEndsAt!.getTime() - subscription!.trialEnd!.getTime()).toBeLessThan(1000);
  expect(await row()).toMatchObject({
    stripeCustomerId: subscription!.customerId,
    stripeSubscriptionId: subscription!.id,
    subscriptionStatus: "trialing",
    stripeSeats: 2,
    trialEndsAt: subscription!.trialEnd,
  });
});

test("provisioning again, or twice at once, makes no second customer or subscription", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, work } = stripeBillingFixture(f.db);
  const [due] = await stripeBillingWork(f.db, new Date(), { limit: 10 });
  // Both calls read the same row before either writes, as two server instances would.
  await Promise.all([work.provision(due!, new Date()), work.provision(due!, new Date())]);
  // A retry from the same stale read, after both stored their results.
  await work.provision(due!, new Date());
  expect(stripe.callsOf("createCustomer").length).toBeGreaterThanOrEqual(2);
  expect(stripe.customers.size).toBe(1);
  expect(stripe.subscriptions.size).toBe(1);
  const stored = await row();
  expect(stored.stripeCustomerId).toBe([...stripe.customers.keys()][0]!);
  expect(stored.stripeSubscriptionId).toBe([...stripe.subscriptions.keys()][0]!);
});

test("when Stripe fails, the organization stays in its trial and provisioning is retried", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const fixture = stripeBillingFixture(f.db);
  fixture.stripe.fail("createTrialSubscription");
  let loop: ReturnType<typeof createStripeBillingLoop> | undefined;
  const clock = fakeTimers(Date.now(), () => loop!.idle());
  loop = createStripeBillingLoop({ db: f.db, work: fixture.work, timers: clock.timers });
  const stop = loop.start();
  await clock.settle();
  const failed = await row();
  expect(failed.stripeSubscriptionId).toBeNull();
  expect(billingAccess(failed, new Date(clock.timers.now())).state).toBe("trial");
  // A hint before the retry is due does not call Stripe for the failed organization again.
  loop.changed([accessHint(f.orgB)]);
  await clock.settle();
  expect(fixture.stripe.callsOf("createTrialSubscription")).toHaveLength(1);
  await clock.advance(minute);
  await stop();
  expect(fixture.stripe.callsOf("createTrialSubscription")).toHaveLength(2);
  expect(fixture.stripe.customers.size).toBe(1);
  expect((await row()).subscriptionStatus).toBe("trialing");
});

test("seats follow membership, and a failed update is reconciled on the retry", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, loop, clock, stop } = await running();
  expect((await row()).stripeSeats).toBe(2);
  await addMember("carol");
  stripe.fail("setSeats");
  loop.changed([accessHint(f.orgA)]);
  await clock.settle();
  expect((await row()).stripeSeats).toBe(2);
  await addMember("dave");
  await clock.advance(minute);
  expect(stripe.callsOf("setSeats").at(-1)?.input).toMatchObject({ seats: 4 });
  expect((await row()).stripeSeats).toBe(4);
  await f.db.delete(member).where(eq(member.userId, "dave"));
  loop.changed([accessHint(f.orgA)]);
  await clock.settle();
  await stop();
  const [subscription] = stripe.subscriptions.values();
  expect(subscription!.seatItem?.quantity).toBe(3);
  expect((await row()).stripeSeats).toBe(3);
});

test("a complimentary organization gets no Stripe objects; unmarking it provisions its new trial", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  await markComplimentary(f.db, f.orgA, { until: null, note: "Design partner" });
  const { stripe, loop, clock, stop } = await running();
  expect(stripe.calls).toEqual([]);
  const unmarked = await unmarkComplimentary(f.db, f.orgA);
  // The script's hint reaches the servers through realtime.
  loop.changed(unmarked.hints);
  await clock.settle();
  await stop();
  expect(stripe.customers.size).toBe(1);
  const [subscription] = stripe.subscriptions.values();
  expect(subscription).toMatchObject({ status: "trialing" });
  expect(Math.abs(subscription!.trialEnd!.getTime() - (Date.now() + 14 * day))).toBeLessThan(
    5 * minute,
  );
});

test("marking an organization complimentary cancels its live subscription", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, loop, clock, stop } = await running();
  const marked = await markComplimentary(f.db, f.orgA, { until: null, note: "Partner" });
  loop.changed(marked.hints);
  await clock.settle();
  await stop();
  expect([...stripe.subscriptions.values()].map(({ status }) => status)).toEqual(["canceled"]);
  const stored = await row();
  expect(stored.subscriptionStatus).toBe("canceled");
  expect(billingAccess(stored, new Date()).state).toBe("complimentary");
});

test.each([
  ["a trial end", "trialing", "paused", "locked"],
  ["a cancellation at the period end", "active", "canceled", "locked"],
  ["a renewal", "active", "active", "active"],
] as const)(
  "%s whose webhook never came is read from Stripe within an hour and a backstop",
  async (_case, stored, actual, expected) => {
    await ensureOrganizationBilling(f.db, f.orgA);
    const { stripe, loop, clock, stop } = await running();
    const subscriptionId = (await row()).stripeSubscriptionId!;
    // Stripe acted 2 hours ago; our row still has what it had before.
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
    // Reconciled rows are no longer due: hints and backstops read Stripe no more.
    const reads = stripe.callsOf("subscriptions").length;
    loop.changed([accessHint(f.orgA)]);
    await clock.advance(15 * minute);
    await stop();
    expect(stripe.callsOf("subscriptions")).toHaveLength(reads);
  },
);

test("a row that still looks due after Stripe was read is read again only after a backstop", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, loop, clock, stop } = await running();
  const subscriptionId = (await row()).stripeSubscriptionId!;
  // Stripe has not ended the trial yet (it is late), so the row stays due.
  const ended = new Date(Math.floor((Date.now() - 2 * 60 * minute) / 1000) * 1000);
  stripe.update(subscriptionId, { trialEnd: ended });
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: ended })
    .where(eq(organizationBilling.organizationId, f.orgA));
  await clock.advance(15 * minute);
  const reads = stripe.callsOf("subscriptions").length;
  loop.changed([accessHint(f.orgA)]);
  await clock.settle();
  expect(stripe.callsOf("subscriptions")).toHaveLength(reads);
  await clock.advance(15 * minute);
  await stop();
  expect(stripe.callsOf("subscriptions").length).toBeGreaterThan(reads);
});

test("an organization whose trial has ended gets no new trial subscription", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: new Date(Date.now() - day),
  });
  const { stripe, stop } = await running();
  await stop();
  expect(stripe.calls).toEqual([]);
});

test("releasing billing for a purge cancels live subscriptions and keeps the customer", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const { stripe, work, stop } = await running();
  await stop();
  const customerId = (await row()).stripeCustomerId!;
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
