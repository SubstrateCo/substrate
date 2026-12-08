import { setupDatabase } from "../../testing/database/database";
import { storeStripeSubscription, unmarkComplimentary } from "../../trusted";
import { organization } from "../organizations/schema";
import { organizationBilling } from "./schema";
import { stripeBillingWork, type StripeSubscriptionFacts } from "./stripe";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const day = 24 * 60 * 60_000;
const now = new Date("2026-12-07T12:00:00.000Z");
const at = (days: number) => new Date(now.getTime() + days * day);

const facts = (change: Partial<StripeSubscriptionFacts> = {}): StripeSubscriptionFacts => ({
  subscriptionId: "sub_1",
  status: "active",
  trialEndsAt: null,
  endedAt: null,
  currentPeriodEnd: at(30),
  cancelAtPeriodEnd: false,
  seats: 2,
  ...change,
});

test("Stripe work lists only organizations whose live subscription differs from their row; a trial without one needs nothing", async () => {
  const ids = ["new", "comp", "comp-live", "ended-trial", "seats", "synced", "canceled"];
  await f.db.insert(organization).values(ids.map((id) => ({ id, name: id, slug: id })));
  const subscription = (id: string) => ({
    stripeCustomerId: `cus_${id}`,
    stripeSubscriptionId: `sub_${id}`,
  });
  await f.db.insert(organizationBilling).values([
    { organizationId: "new", trialEndsAt: at(14) },
    { organizationId: "comp", complimentary: true },
    {
      organizationId: "comp-live",
      complimentary: true,
      ...subscription("comp-live"),
      subscriptionStatus: "trialing",
    },
    { organizationId: "ended-trial", trialEndsAt: at(-1) },
    // No member rows: 0 seats, and Stripe has 3.
    {
      organizationId: "seats",
      trialEndsAt: at(-30),
      ...subscription("seats"),
      subscriptionStatus: "active",
      stripeSeats: 3,
    },
    {
      organizationId: "synced",
      trialEndsAt: at(-30),
      ...subscription("synced"),
      subscriptionStatus: "past_due",
      stripeSeats: 0,
    },
    {
      organizationId: "canceled",
      trialEndsAt: at(-30),
      ...subscription("canceled"),
      subscriptionStatus: "canceled",
      stripeSeats: 3,
    },
  ]);
  const work = await stripeBillingWork(f.db, now, { limit: 10 });
  // "new" is in its trial without a subscription: billing setup is the owner's Checkout.
  expect(work.map((row) => row.organizationId)).toEqual(["comp-live", "seats"]);
  expect(work.find((row) => row.organizationId === "seats")?.seats).toBe(0);
  expect(
    (await stripeBillingWork(f.db, now, { limit: 10, skip: ["seats"] })).map(
      (row) => row.organizationId,
    ),
  ).toEqual(["comp-live"]);
});

test("a subscription's end only moves later, ever-paid never goes back, and the same facts change nothing", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(-30),
    stripeCustomerId: "cus_a",
  });
  const store = (subscription: StripeSubscriptionFacts, everPaid: boolean) =>
    storeStripeSubscription(f.db, { customerId: "cus_a", subscription, everPaid });
  const canceled = facts({ status: "canceled", endedAt: at(-2) });
  expect((await store(canceled, true)).hints).toHaveLength(1);
  // A late event read an older end and no payment; the row keeps what it knew.
  const late = await store(facts({ status: "canceled", endedAt: at(-5) }), false);
  expect(late.hints).toEqual([]);
  const [row] = await f.db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organizationId, f.orgA));
  expect(row).toMatchObject({ subscriptionEndedAt: at(-2), everPaid: true });
  expect((await store(canceled, true)).hints).toEqual([]);
});

test("unmarking detaches an ended status but keeps its ID as the reset boundary, and keeps a live one", async () => {
  await f.db.insert(organizationBilling).values([
    {
      organizationId: f.orgA,
      complimentary: true,
      stripeCustomerId: "cus_a",
      stripeSubscriptionId: "sub_a",
      subscriptionStatus: "canceled",
    },
    {
      organizationId: f.orgB,
      complimentary: true,
      stripeCustomerId: "cus_b",
      stripeSubscriptionId: "sub_b",
      subscriptionStatus: "active",
    },
  ]);
  expect((await unmarkComplimentary(f.db, f.orgA, now)).result).toMatchObject({
    stripeCustomerId: "cus_a",
    stripeSubscriptionId: "sub_a",
    subscriptionStatus: null,
    trialEndsAt: at(14),
  });
  expect((await unmarkComplimentary(f.db, f.orgB, now)).result).toMatchObject({
    stripeSubscriptionId: "sub_b",
    subscriptionStatus: "active",
  });
});

test("a pre-reset sync cannot restore the detached subscription, even with stale trialing facts", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    complimentary: true,
    stripeCustomerId: "cus_reset",
    stripeSubscriptionId: "sub_old",
    subscriptionStatus: "canceled",
    subscriptionEndedAt: now,
  });
  await unmarkComplimentary(f.db, f.orgA, now);
  for (const status of ["canceled", "trialing"] as const) {
    await storeStripeSubscription(f.db, {
      customerId: "cus_reset",
      subscription: facts({ subscriptionId: "sub_old", status, trialEndsAt: at(1) }),
      everPaid: status === "canceled",
    });
    const [row] = await f.db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organizationId, f.orgA));
    expect(row).toMatchObject({ subscriptionStatus: null, trialEndsAt: at(14), everPaid: true });
  }
  await storeStripeSubscription(f.db, {
    customerId: "cus_reset",
    subscription: facts({ subscriptionId: "sub_new", status: "trialing", trialEndsAt: at(14) }),
    everPaid: false,
  });
  const [row] = await f.db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organizationId, f.orgA));
  expect(row).toMatchObject({ stripeSubscriptionId: "sub_new", subscriptionStatus: "trialing" });
});
