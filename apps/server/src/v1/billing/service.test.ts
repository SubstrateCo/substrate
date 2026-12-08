import { billingAccess, billingReturnPath } from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import { createRepositories } from "@substrate/database";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  stripeBillingWork,
} from "@substrate/database/trusted";

import { organizationBilling } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createBillingService } from "./service";
import { signedEvent, stripeBillingFixture, type EventObject } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const day = 24 * 60 * 60_000;
const apiURL = "https://api.example.test";

async function scope(userId: string, organizationId = f.orgA) {
  await f.verifyEmails();
  return {
    ...scopeFixture(),
    userId,
    organizationId,
    repositories: await createRepositories(f.db).forSession(
      { userId, organizationId },
      { allowLocked: true },
    ),
  };
}

/** Organization A with a provisioned trial, and a billing service on the fake Stripe. */
async function provisioned() {
  await ensureOrganizationBilling(f.db, f.orgA);
  const fixture = stripeBillingFixture(f.db);
  const service = createBillingService({
    db: f.db,
    apiURL,
    stripe: { client: fixture.stripe.client, work: fixture.work },
  });
  const [due] = await stripeBillingWork(f.db, new Date(), { limit: 1 });
  await fixture.work.provision(due!, new Date());
  const row = (await readOrganizationBilling(f.db, f.orgA))!;
  return {
    ...fixture,
    service,
    customerId: row.stripeCustomerId!,
    subscriptionId: row.stripeSubscriptionId!,
    /** Sends a signed event about the customer and returns the row it leaves. */
    async deliver(type: string, object: Partial<EventObject> = {}) {
      const { payload, signature } = await signedEvent(type, {
        object: "subscription",
        customer: row.stripeCustomerId,
        ...object,
      });
      const result = await service.webhook(payload, signature);
      expect(result.success).toBe(true);
      return (await readOrganizationBilling(f.db, f.orgA))!;
    },
  };
}

const state = (row: Parameters<typeof billingAccess>[0]) => billingAccess(row, new Date());

test("each Stripe subscription status gives the organization its access state", async () => {
  const s = await provisioned();
  expect(state(await s.deliver("customer.subscription.created"))).toMatchObject({
    state: "trial",
    open: true,
  });

  // The trial ends without a card: Stripe pauses the subscription and the workspace locks.
  const trialEnded = new Date(Math.floor((Date.now() - day) / 1000) * 1000);
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: trialEnded })
    .where(eq(organizationBilling.organizationId, f.orgA));
  s.stripe.update(s.subscriptionId, { status: "paused", trialEnd: trialEnded });
  const paused = await s.deliver("customer.subscription.paused");
  expect(state(paused)).toMatchObject({
    state: "locked",
    open: false,
    deletionDueAt: new Date(trialEnded.getTime() + 7 * day),
  });

  // The owner adds a card in the portal; the same subscription resumes and is paid.
  s.stripe.update(s.subscriptionId, { status: "active" });
  s.stripe.payInvoice(s.customerId, 1600);
  const active = await s.deliver("invoice.paid", { object: "invoice" });
  expect(state(active).state).toBe("active");
  expect(active.everPaid).toBe(true);

  s.stripe.update(s.subscriptionId, { status: "past_due" });
  expect(state(await s.deliver("invoice.payment_failed", { object: "invoice" }))).toMatchObject({
    state: "past_due",
    open: true,
  });

  // Stripe's retries ran out and it canceled: a paid organization waits 30 days for deletion.
  const endedAt = new Date(Math.floor((Date.now() - day / 2) / 1000) * 1000);
  s.stripe.update(s.subscriptionId, { status: "canceled", endedAt });
  const canceled = await s.deliver("customer.subscription.deleted");
  expect(canceled.subscriptionEndedAt).toEqual(endedAt);
  expect(state(canceled)).toMatchObject({
    state: "locked",
    lockedAt: endedAt,
    deletionDueAt: new Date(endedAt.getTime() + 30 * day),
  });
});

test("duplicate and out-of-order events leave the row as Stripe has it, and hint only once", async () => {
  const s = await provisioned();
  // The trial subscription was canceled; then Checkout started a new, active subscription.
  const endedAt = new Date(Math.floor((Date.now() - day) / 1000) * 1000);
  s.stripe.update(s.subscriptionId, { status: "canceled", endedAt });
  const replacement = s.stripe.addSubscription({
    customerId: s.customerId,
    seats: 2,
    status: "active",
    trialEnd: null,
    created: new Date(Date.now() + 1000),
  });
  s.stripe.payInvoice(s.customerId, 1600);
  const before = s.hints.length;
  const events = [
    "checkout.session.completed",
    "invoice.paid",
    // The old subscription's cancellation arrives last, and twice.
    "customer.subscription.deleted",
    "customer.subscription.deleted",
    "customer.subscription.created",
  ];
  const rows = [];
  for (const type of events) rows.push(await s.deliver(type));
  expect(s.hints.length - before).toBe(1);
  for (const row of rows)
    expect(row).toMatchObject({
      stripeSubscriptionId: replacement.id,
      subscriptionStatus: "active",
      everPaid: true,
    });
  expect(state(rows.at(-1)!).state).toBe("active");
});

test.each([
  ["stays open after cancellation", "active", "canceled", "locked"],
  ["stays locked after payment", "paused", "active", "active"],
] as const)(
  "crossed webhooks: a handler with an older read that writes last never leaves a workspace that %s",
  async (_case, older, newer, expected) => {
    const s = await provisioned();
    const trialEnded = new Date(Math.floor((Date.now() - day) / 1000) * 1000);
    await f.db
      .update(organizationBilling)
      .set({ trialEndsAt: trialEnded })
      .where(eq(organizationBilling.organizationId, f.orgA));
    s.stripe.payInvoice(s.customerId, older === "active" ? 1600 : 0);
    s.stripe.update(s.subscriptionId, { status: older, trialEnd: trialEnded });
    await s.deliver("customer.subscription.updated");
    // The first handler reads the older state, and its answer is slow.
    const hold = s.stripe.holdNextRead();
    const slow = s.deliver("customer.subscription.updated");
    await hold.reached;
    // Stripe changes; a second handler reads and writes the newer state first.
    s.stripe.update(s.subscriptionId, {
      status: newer,
      endedAt: newer === "canceled" ? new Date(Math.floor(Date.now() / 1000) * 1000) : null,
    });
    expect((await s.deliver("customer.subscription.updated")).subscriptionStatus).toBe(newer);
    // The slow handler writes last.
    hold.release();
    const final = await slow;
    expect(final.subscriptionStatus).toBe(newer);
    expect(state(final).state).toBe(expected);
  },
);

test("a webhook with a wrong signature is refused and reads nothing from Stripe", async () => {
  const s = await provisioned();
  const calls = s.stripe.calls.length;
  const { payload, signature } = await signedEvent("customer.subscription.deleted", {
    object: "subscription",
    customer: s.customerId,
  });
  const forged = payload.replace("customer.subscription.deleted", "customer.subscription.updated");
  for (const [body, header] of [
    [forged, signature],
    [payload, "t=1,v1=0000"],
  ] as const)
    expect(await s.service.webhook(body, header)).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
  expect(s.stripe.calls.length).toBe(calls);
});

test("events about other customers or other topics change nothing", async () => {
  const s = await provisioned();
  const calls = s.stripe.calls.length;
  for (const [type, customer] of [
    ["customer.subscription.updated", "cus_unknown"],
    ["payment_intent.created", s.customerId],
  ] as const) {
    const { payload, signature } = await signedEvent(type, { object: "subscription", customer });
    expect(await s.service.webhook(payload, signature)).toEqual({
      success: true,
      data: { synced: false },
    });
  }
  expect(s.stripe.calls.length).toBe(calls);
});

test("only the owner opens a Stripe page; a live subscription opens the portal", async () => {
  const s = await provisioned();
  expect(await s.service.openSession(await scope("bob"))).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  const opened = await s.service.openSession(await scope("alice"));
  expect(opened).toMatchObject({ success: true, data: { kind: "portal" } });
  // Stripe returns to the public desktop handoff for the app's own billing path, nowhere else.
  expect(s.stripe.callsOf("portal").at(-1)?.input).toEqual({
    customerId: s.customerId,
    returnURL: desktopHandoffURL(billingReturnPath, apiURL),
  });
  expect(new URL(desktopHandoffURL(billingReturnPath, apiURL)).origin).toBe(apiURL);
});

test("a locked organization's owner gets Checkout for a new subscription once the old one ended", async () => {
  const s = await provisioned();
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: new Date(Date.now() - day) })
    .where(eq(organizationBilling.organizationId, f.orgA));
  s.stripe.update(s.subscriptionId, { status: "canceled", endedAt: new Date() });
  await s.deliver("customer.subscription.deleted");
  const opened = await s.service.openSession(await scope("alice"));
  expect(opened).toMatchObject({ success: true, data: { kind: "checkout" } });
  expect(s.stripe.callsOf("checkout").at(-1)?.input).toEqual({
    customerId: s.customerId,
    organizationId: f.orgA,
    seats: 2,
    returnURL: desktopHandoffURL(billingReturnPath, apiURL),
  });
});

test("a payment whose webhook never came opens the workspace when the owner returns, without a second subscription", async () => {
  const s = await provisioned();
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: new Date(Date.now() - day) })
    .where(eq(organizationBilling.organizationId, f.orgA));
  s.stripe.update(s.subscriptionId, { status: "canceled", endedAt: new Date() });
  await s.deliver("customer.subscription.deleted");
  // The owner paid in Checkout; its webhooks were lost.
  s.stripe.addSubscription({
    customerId: s.customerId,
    seats: 2,
    status: "active",
    trialEnd: null,
    created: new Date(Date.now() + 1000),
  });
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "portal" },
  });
  expect(s.stripe.callsOf("checkout")).toEqual([]);
  expect(state((await readOrganizationBilling(f.db, f.orgA))!).state).toBe("active");
});

test("an organization without a Stripe customer gets one before Checkout", async () => {
  // A complimentary period ended: the organization never had Stripe objects.
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    complimentary: true,
    complimentaryUntil: new Date(Date.now() - day),
  });
  const { stripe, work } = stripeBillingFixture(f.db);
  const service = createBillingService({
    db: f.db,
    apiURL,
    stripe: { client: stripe.client, work },
  });
  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  const customerId = (await readOrganizationBilling(f.db, f.orgA))?.stripeCustomerId;
  expect(stripe.customers.has(customerId!)).toBe(true);
  expect(stripe.callsOf("checkout").at(-1)?.input).toMatchObject({ customerId });
});

test("a complimentary organization, or a server without Stripe, has nothing to pay", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  await markComplimentary(f.db, f.orgA, { until: null, note: null });
  const { stripe, work } = stripeBillingFixture(f.db);
  const service = createBillingService({
    db: f.db,
    apiURL,
    stripe: { client: stripe.client, work },
  });
  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  const unconfigured = createBillingService({ db: f.db, apiURL });
  expect(await unconfigured.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: { code: "CONFLICT", userMessage: "Payments are not set up on this server." },
  });
  expect(await unconfigured.openSession(await scope("bob"))).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(stripe.calls).toEqual([]);
});
