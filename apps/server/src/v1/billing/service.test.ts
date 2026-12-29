import { billingAccess, billingReturnPath } from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import { createRepositories } from "@substrate/database";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  stripeBillingWork,
  unmarkComplimentary,
} from "@substrate/database/trusted";

import { member, organizationBilling } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries, selectsFrom } from "../../../../../packages/database/src/testing/queries";
import { scopeFixture } from "../../test-support";
import { createBillingService } from "./service";
import { createStripeBillingWork } from "./stripe-billing";
import { signedEvent, stripeBillingFixture, type EventObject } from "./test-support";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const day = 24 * 60 * 60_000;
const apiURL = "https://api.example.test";

async function scope(userId: string, organizationId = f.orgA, db = f.db) {
  await f.verifyEmails();
  return {
    ...scopeFixture(),
    userId,
    organizationId,
    repositories: await createRepositories(db).forSession(
      { userId, organizationId },
      { allowLocked: true },
    ),
  };
}

/** Organization A in its trial, and a billing service on the fake Stripe. */
async function trialing() {
  await ensureOrganizationBilling(f.db, f.orgA);
  const fixture = stripeBillingFixture(f.db);
  const service = createBillingService({
    apiURL,
    stripe: { client: fixture.stripe.client, work: fixture.work },
  });
  return { ...fixture, service };
}

/**
 * Organization A after the owner's billing setup: Checkout made its managed trialing
 * subscription, and the completion's webhook synced the row.
 */
async function provisioned() {
  const fixture = await trialing();
  const { service } = fixture;
  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  const customerId = (await readOrganizationBilling(f.db, f.orgA))!.stripeCustomerId!;
  const subscription = fixture.stripe.completeCheckout(customerId);
  const deliver = async (type: string, object: Partial<EventObject> = {}) => {
    const { payload, signature } = await signedEvent(type, {
      object: "subscription",
      customer: customerId,
      ...object,
    });
    const result = await service.webhook(payload, signature);
    expect(result.success).toBe(true);
    return (await readOrganizationBilling(f.db, f.orgA))!;
  };
  await deliver("checkout.session.completed", { object: "checkout.session" });
  return {
    ...fixture,
    customerId,
    subscriptionId: subscription.id,
    /** Sends a signed event about the customer and returns the row it leaves. */
    deliver,
  };
}

const state = (row: Parameters<typeof billingAccess>[0]) => billingAccess(row, new Date());

test("each Stripe subscription status gives the organization its access state", async () => {
  const s = await provisioned();
  expect(state(await s.deliver("customer.subscription.created"))).toMatchObject({
    state: "trial",
    open: true,
  });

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
    const hold = s.stripe.holdNextRead();
    const slow = s.deliver("customer.subscription.updated");
    await hold.reached;
    s.stripe.update(s.subscriptionId, {
      status: newer,
      endedAt: newer === "canceled" ? new Date(Math.floor(Date.now() / 1000) * 1000) : null,
    });
    expect((await s.deliver("customer.subscription.updated")).subscriptionStatus).toBe(newer);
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
  expect(s.stripe.callsOf("portal").at(-1)?.input).toEqual({
    customerId: s.customerId,
    returnURL: desktopHandoffURL(billingReturnPath, apiURL),
  });
  expect(new URL(desktopHandoffURL(billingReturnPath, apiURL)).origin).toBe(apiURL);
});

test("billing accepts a multi-role owner but refuses an admin without an owner role", async () => {
  const s = await trialing();
  await f.db.update(member).set({ role: "admin, owner" }).where(eq(member.userId, "alice"));
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  await f.db.update(member).set({ role: "admin,member" }).where(eq(member.userId, "bob"));
  const calls = s.stripe.calls.length;
  expect(await s.service.openSession(await scope("bob"))).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(s.stripe.calls.length).toBe(calls);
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
  // A canceled subscription cannot resume: a new one, with a card and no trial.
  expect(s.stripe.callsOf("checkout").at(-1)?.input).toEqual({
    customerId: s.customerId,
    organizationId: f.orgA,
    seats: 2,
    trialEnd: null,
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
  expect(s.stripe.callsOf("checkout")).toHaveLength(1);
  expect(state((await readOrganizationBilling(f.db, f.orgA))!).state).toBe("active");
});

test("first Checkout refreshes billing after customer creation and counts seats once", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    complimentary: true,
    complimentaryUntil: new Date(Date.now() - day),
  });
  const { db, queries } = recordQueries();
  const { stripe, work } = stripeBillingFixture(db);
  const service = createBillingService({
    apiURL,
    stripe: { client: stripe.client, work },
  });
  const owner = await scope("alice", f.orgA, db);
  queries.length = 0;
  expect(await service.openSession(owner)).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  const customerId = (await readOrganizationBilling(f.db, f.orgA))?.stripeCustomerId;
  expect(stripe.customers.has(customerId!)).toBe(true);
  expect(stripe.callsOf("checkout").at(-1)?.input).toMatchObject({ customerId, seats: 2 });
  expect({
    billingReads: queries.filter((query) => selectsFrom(query, "organization_billing")).length,
    seatCounts: queries.filter((query) => /count\(\*\)\s+from\s+"member"/i.test(query)).length,
  }).toEqual({ billingReads: 2, seatCounts: 1 });
});

async function duringCustomerCreation(change: (organizationId: string) => Promise<void>) {
  const { service, stripe } = await trialing();
  const createCustomer = stripe.client.createCustomer.bind(stripe.client);
  stripe.client.createCustomer = async (input, key) => {
    const customerId = await createCustomer(input, key);
    await change(input.organizationId);
    return customerId;
  };
  return { service, stripe };
}

test("complimentary access granted during Stripe customer creation prevents first Checkout", async () => {
  const { service, stripe } = await duringCustomerCreation(async (organizationId) => {
    await markComplimentary(f.db, organizationId, { until: null, note: null });
  });

  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: {
      code: "CONFLICT",
      userMessage: "This workspace is complimentary; it has nothing to pay.",
    },
  });
  expect(stripe.callsOf("checkout")).toHaveLength(0);
});

async function demoteAlice(organizationId: string) {
  await f.db
    .update(member)
    .set({ role: "admin" })
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, "alice")));
}

test("ownership revoked during Stripe customer creation prevents first Checkout", async () => {
  const { service, stripe } = await duringCustomerCreation(demoteAlice);

  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(stripe.callsOf("checkout")).toHaveLength(0);
});

test("ownership revoked during Stripe subscription sync prevents opening the portal", async () => {
  const { service, stripe } = await provisioned();
  const hold = stripe.holdNextRead();
  const session = service.openSession(await scope("alice"));
  await hold.reached;
  await demoteAlice(f.orgA);
  hold.release();

  expect(await session).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(stripe.callsOf("portal")).toHaveLength(0);
});

test("complimentary access granted during Stripe sync prevents a payment session", async () => {
  const { service, stripe, work } = await trialing();
  await work.ensureCustomer(f.orgA, null);
  const hold = stripe.holdNextRead();
  const session = service.openSession(await scope("alice"));
  await hold.reached;
  await markComplimentary(f.db, f.orgA, { until: null, note: null });
  hold.release();

  expect(await session).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(stripe.callsOf("checkout")).toHaveLength(0);
  expect(stripe.callsOf("portal")).toHaveLength(0);
});

test("a complimentary organization, or a server without Stripe, has nothing to pay", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  await markComplimentary(f.db, f.orgA, { until: null, note: null });
  const { stripe, work } = stripeBillingFixture(f.db);
  const service = createBillingService({
    apiURL,
    stripe: { client: stripe.client, work },
  });
  expect(await service.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  const unconfigured = createBillingService({ apiURL });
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

const hour = 60 * 60_000;
const customerOf = async () => (await readOrganizationBilling(f.db, f.orgA))!.stripeCustomerId!;

/** The owner completes the open Checkout, and its webhook arrives. */
async function complete(s: Awaited<ReturnType<typeof trialing>>) {
  const customerId = await customerOf();
  const subscription = s.stripe.completeCheckout(customerId);
  const { payload, signature } = await signedEvent("checkout.session.completed", {
    object: "checkout.session",
    customer: customerId,
  });
  expect((await s.service.webhook(payload, signature)).success).toBe(true);
  return subscription;
}

test("billing setup in the trial is a managed Checkout without a card that trials until the row's trial end", async () => {
  const s = await trialing();
  const { trialEndsAt } = (await readOrganizationBilling(f.db, f.orgA))!;
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  expect(s.stripe.callsOf("checkout").at(-1)?.input).toEqual({
    customerId: await customerOf(),
    organizationId: f.orgA,
    seats: 2,
    trialEnd: trialEndsAt,
    returnURL: desktopHandoffURL(billingReturnPath, apiURL),
  });
  const subscription = await complete(s);
  const set = (await readOrganizationBilling(f.db, f.orgA))!;
  expect(set).toMatchObject({
    stripeSubscriptionId: subscription.id,
    subscriptionStatus: "trialing",
    trialEndsAt: new Date(Math.floor(trialEndsAt!.getTime() / 1000) * 1000),
  });
  expect(state(set).state).toBe("trial");
});

test.each([
  ["more than Stripe's 48-hour minimum is left", 50 * hour, true],
  ["less than Stripe's 48-hour minimum is left", 47 * hour, false],
  ["the trial is over and no setup was done", -day, false],
] as const)(
  "without a subscription, when %s, Checkout trials until the row's trial end only if it can",
  async (_case, left, trials) => {
    const s = await trialing();
    const trialEndsAt = new Date(Date.now() + left);
    await f.db
      .update(organizationBilling)
      .set({ trialEndsAt })
      .where(eq(organizationBilling.organizationId, f.orgA));
    expect(await s.service.openSession(await scope("alice"))).toMatchObject({
      success: true,
      data: { kind: "checkout" },
    });
    expect(s.stripe.callsOf("checkout").at(-1)?.input.trialEnd).toEqual(
      trials ? trialEndsAt : null,
    );
    const subscription = await complete(s);
    expect(subscription.status).toBe(trials ? "trialing" : "active");
  },
);

test.each(["trialing", "paused", "active", "past_due"] as const)(
  "a %s subscription opens the portal, never a second Checkout",
  async (status) => {
    const s = await provisioned();
    s.stripe.update(s.subscriptionId, { status });
    await s.deliver("customer.subscription.updated");
    const checkouts = s.stripe.callsOf("checkout").length;
    expect(await s.service.openSession(await scope("alice"))).toMatchObject({
      success: true,
      data: { kind: "portal" },
    });
    expect(s.stripe.callsOf("checkout")).toHaveLength(checkouts);
  },
);

test("billing setup opened twice leaves one Checkout that can complete, and then the portal", async () => {
  const s = await trialing();
  for (let opened = 0; opened < 2; opened++)
    expect(await s.service.openSession(await scope("alice"))).toMatchObject({
      success: true,
      data: { kind: "checkout" },
    });
  expect([...s.stripe.sessions.values()].map(({ status }) => status)).toEqual(["open"]);
  await complete(s);
  const customerId = await customerOf();
  expect([...s.stripe.sessions.values()].map(({ status }) => status)).toEqual(["complete"]);
  expect(() => s.stripe.completeCheckout(customerId)).toThrow("No open Checkout session");
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "portal" },
  });
  expect(s.stripe.subscriptions.size).toBe(1);
});

test("after a canceled subscription, Checkout collects a card even while the row's trial still runs", async () => {
  const s = await provisioned();
  const { trialEndsAt } = (await readOrganizationBilling(f.db, f.orgA))!;
  expect(trialEndsAt!.getTime() - Date.now()).toBeGreaterThan(10 * day);
  s.stripe.update(s.subscriptionId, { status: "canceled", endedAt: new Date() });
  await s.deliver("customer.subscription.deleted");
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  expect(s.stripe.callsOf("checkout").at(-1)?.input.trialEnd).toBeNull();
});

test("after un-marking, billing setup trials again although Stripe still lists the old canceled subscription", async () => {
  const s = await provisioned();
  await markComplimentary(f.db, f.orgA, { until: null, note: null });
  const [due] = await stripeBillingWork(f.db, new Date(), { limit: 10 });
  await s.work.provision(due!);
  expect((await readOrganizationBilling(f.db, f.orgA))!.subscriptionStatus).toBe("canceled");
  await unmarkComplimentary(f.db, f.orgA);
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: true,
    data: { kind: "checkout" },
  });
  const row = (await readOrganizationBilling(f.db, f.orgA))!;
  expect(row.subscriptionStatus).toBeNull();
  expect(s.stripe.callsOf("checkout").at(-1)?.input.trialEnd).toEqual(row.trialEndsAt);
});

test("two server instances return consistent Checkout responses from the shared adapter", async () => {
  const s = await trialing();
  const otherWork = createStripeBillingWork({
    db: f.db,
    publish: s.publish,
    stripe: s.stripe.client,
  });
  const other = createBillingService({
    apiURL,
    stripe: { client: s.stripe.client, work: otherWork },
  });
  const owner = await scope("alice");
  const results = await Promise.all([s.service.openSession(owner), other.openSession(owner)]);
  const urls = results.map((result) => {
    if (!result.success) throw new Error(result.error.code);
    expect(result.data.kind).toBe("checkout");
    return result.data.url;
  });
  expect(new Set(urls).size).toBe(1);
  expect(s.stripe.sessions.size).toBe(1);
  expect([...s.stripe.sessions.values()].map(({ status }) => status)).toEqual(["open"]);
});

test("complimentary removal in the cancellation's exact second starts a genuinely new managed trial", async () => {
  const s = await provisioned();
  await markComplimentary(f.db, f.orgA, { until: null, note: null });
  const [due] = await stripeBillingWork(f.db, new Date(), { limit: 10 });
  await s.work.provision(due!);
  const ended = (await readOrganizationBilling(f.db, f.orgA))!.subscriptionEndedAt!;
  await unmarkComplimentary(f.db, f.orgA, ended);
  const opened = await s.service.openSession(await scope("alice"));
  expect(opened).toMatchObject({ success: true, data: { kind: "checkout" } });
  const fresh = await complete(s);
  expect(fresh.id).not.toBe(s.subscriptionId);
  expect(fresh).toMatchObject({ status: "trialing" });
  expect(fresh.trialEnd).toEqual(new Date(Math.floor((ended.getTime() + 14 * day) / 1000) * 1000));
});

test("an incomplete subscription without a recoverable Checkout cannot start a second subscription", async () => {
  const s = await provisioned();
  s.stripe.update(s.subscriptionId, { status: "incomplete" });
  await s.deliver("customer.subscription.updated");
  const sessions = s.stripe.sessions.size;
  expect(await s.service.openSession(await scope("alice"))).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(s.stripe.sessions.size).toBe(sessions);
});

test("delayed Checkout success syncs payment after an unpaid completion without granting early access", async () => {
  const s = await provisioned();
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: new Date(Date.now() - day) })
    .where(eq(organizationBilling.organizationId, f.orgA));
  s.stripe.update(s.subscriptionId, { status: "incomplete", trialEnd: null });
  const pending = await s.deliver("checkout.session.completed", {
    object: "checkout.session",
    payment_status: "unpaid",
  });
  expect(state(pending).open).toBe(false);
  const failed = await signedEvent("checkout.session.async_payment_failed", {
    object: "checkout.session",
    customer: s.customerId,
    payment_status: "unpaid",
  });
  expect(await s.service.webhook(failed.payload, failed.signature)).toMatchObject({
    success: true,
    data: { synced: true },
  });
  expect(state((await readOrganizationBilling(f.db, f.orgA))!).open).toBe(false);
  s.stripe.update(s.subscriptionId, { status: "active" });
  s.stripe.payInvoice(s.customerId, 1600);
  const paid = await s.deliver("checkout.session.async_payment_succeeded", {
    object: "checkout.session",
    payment_status: "paid",
  });
  expect(paid).toMatchObject({ subscriptionStatus: "active", everPaid: true });
  expect(state(paid).open).toBe(true);
});
