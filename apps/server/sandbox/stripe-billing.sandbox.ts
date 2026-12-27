/**
 * Billing against a real Stripe sandbox: our adapter's requests, our reading of Stripe's answers,
 * our webhook route and sync, and the access state we derive. Opt-in and slow (minutes): run it
 * with `bun run test:stripe-sandbox`, which sets STRIPE_SANDBOX_E2E=1. It needs a test-mode key
 * (STRIPE_SECRET_KEY), the seat price (STRIPE_SEAT_PRICE_ID) on a product with an eligible tax
 * code, Managed Payments active on the account, the `stripe listen` signing secret
 * (STRIPE_WEBHOOK_SECRET) and the Stripe CLI on the PATH. It refuses a live key.
 *
 * Every subscription starts in Stripe's hosted Checkout, which only a person can complete (Stripe
 * shows a captcha to automated browsers). The cases that need a completed Checkout run only with
 * STRIPE_SANDBOX_CHECKOUT=manual: the spec writes each Checkout URL to STRIPE_SANDBOX_CHECKOUT_FILE
 * (a temporary file by default) and waits until someone completes it. The other cases run alone.
 *
 * Each case runs on its own Stripe test clock, so trials, renewals and retries pass in seconds.
 * Our adapter creates customers without a clock, so each case creates its customer on the clock
 * and stores it on the billing row first; billing setup uses a stored customer as it uses one from
 * an earlier setup. Rows change only through our webhook route (`stripe listen` forwards real,
 * signed events to it) or through the work the loop runs, never through a direct sync. Deleting
 * the clocks at the end deletes their customers.
 */
import { billingAccess, billingNotice, billingReturnPath } from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import { createRepositories } from "@substrate/database";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  storeStripeCustomer,
  stripeBillingWork,
  unmarkComplimentary,
} from "@substrate/database/trusted";

import { member, organizationBilling, user } from "../../../packages/database/src/schema";
import { setupDatabase } from "../../../packages/database/src/testing/database/database";
import {
  requireStripeSandboxEnvironment,
  stripeSandboxAccountId,
} from "../scripts/stripe-sandbox-guard";
import { createStripeBilling } from "../src/integrations/stripe/client";
import type { StripeBilling } from "../src/integrations/stripe/types";
import type { CommittedPublisher } from "../src/shared/committed";
import { scopeFixture } from "../src/test-support";
import { createBillingService } from "../src/v1/billing/service";
import { createStripeBillingWork } from "../src/v1/billing/stripe-billing";
import { createStripeWebhookRoutes } from "../src/v1/billing/webhook-routes";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Stripe from "stripe";
import { z } from "zod";

const secretKey = requireStripeSandboxEnvironment(process.env);
const manual = process.env.STRIPE_SANDBOX_CHECKOUT === "manual";
const checkoutFile =
  process.env.STRIPE_SANDBOX_CHECKOUT_FILE ??
  join(tmpdir(), "substrate-stripe-sandbox-checkout.txt");

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const caseTimeoutMs = 15 * minute;
/** A case that waits for a person to complete Stripe's hosted Checkout, once or twice. */
const manualCaseTimeoutMs = 45 * minute;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const fromSeconds = (value: number) => new Date(value * 1000);
/** Assertions must never dump a Checkout URL or client secret on failure. */
const sessionFacts = ({ url: _url, client_secret: _secret, ...session }: Stripe.Checkout.Session) =>
  session;

/** Waits until `read` gives a value that `done` accepts; Stripe and its webhooks take seconds. */
async function eventually<T>(
  what: string,
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 2 * minute,
) {
  const started = Date.now();
  let last = await read();
  while (!done(last)) {
    if (Date.now() - started > timeoutMs)
      throw new Error(`Timed out waiting for ${what}. Last value: ${JSON.stringify(last)}`);
    await Bun.sleep(500);
    last = await read();
  }
  return last;
}

/** What the spec records of a delivered event: its type and the customer its object names. */
const deliveredEvent = z.object({
  type: z.string(),
  data: z.object({
    object: z.object({
      object: z.string(),
      id: z.string().optional(),
      customer: z
        .string()
        .nullish()
        .catch(null)
        .transform((value) => value ?? null),
    }),
  }),
});

interface Delivery {
  type: string;
  /** The customer the event's object names, read from the raw payload. */
  customer: string | null;
  status: number;
}

describe("Stripe sandbox", () => {
  const f = setupDatabase();
  const seatPriceId = process.env.STRIPE_SEAT_PRICE_ID ?? "";
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  const stripe = new Stripe(secretKey, {
    apiVersion: "2026-11-18.endive",
    maxNetworkRetries: 2,
    timeout: 20_000,
  });
  // Tag the adapter's resources too, without adding test-only metadata to production billing.
  const createSession = stripe.checkout.sessions.create.bind(stripe.checkout.sessions);
  stripe.checkout.sessions.create = (params, options) =>
    createSession(
      {
        ...params,
        metadata: { ...params?.metadata, substrate_test: "1" },
        subscription_data: {
          ...params?.subscription_data,
          metadata: { ...params?.subscription_data?.metadata, substrate_test: "1" },
        },
      },
      options,
    );
  const client = createStripeBilling({ secretKey, webhookSecret, seatPriceId }, stripe);
  const publish: CommittedPublisher = async (committed) => committed.result;

  // Counts the subscription reads of each webhook sync, to check the re-read limit.
  const syncReads = new AsyncLocalStorage<{ reads: number }>();
  const counted: StripeBilling = {
    ...client,
    subscriptions(customerId) {
      const store = syncReads.getStore();
      if (store) store.reads++;
      return client.subscriptions(customerId);
    },
  };
  const work = createStripeBillingWork({ db: f.db, publish, stripe: counted });
  const syncs: { customerId: string; reads: number; ok: boolean; synced: boolean }[] = [];
  const webhookWork: typeof work = {
    ...work,
    syncCustomer: (customerId) => {
      const store = { reads: 0 };
      return syncReads.run(store, async () => {
        try {
          const synced = await work.syncCustomer(customerId);
          syncs.push({ customerId, reads: store.reads, ok: true, synced });
          return synced;
        } catch (error) {
          syncs.push({ customerId, reads: store.reads, ok: false, synced: false });
          throw error;
        }
      });
    },
  };

  const deliveries: Delivery[] = [];
  const clocks: string[] = [];
  /** Every customer the run made, to check that each subscription they got is managed. */
  const customers: string[] = [];
  let server: ReturnType<typeof Bun.serve> | undefined;
  let listener: Bun.Subprocess<"ignore", "ignore", "pipe"> | undefined;
  let apiURL = "";
  let service: ReturnType<typeof createBillingService>;

  beforeAll(async () => {
    const account = await stripe.accounts.retrieve(null);
    if (account.id !== stripeSandboxAccountId)
      throw new Error("The Stripe sandbox spec refuses any other account.");
    const price = await stripe.prices.retrieve(seatPriceId);
    if (price.livemode) throw new Error("The Stripe sandbox spec refuses a live price.");
    // Our webhook route and billing service, served as the API serves them.
    const app = new Hono().route(
      "/api/webhooks/stripe",
      createStripeWebhookRoutes({
        webhook: (payload, signature) => service.webhook(payload, signature),
      }),
    );
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        // Stripe returns the browser to the desktop handoff after Checkout and the portal.
        if (request.method !== "POST") return new Response("Back from Stripe.");
        const body = await request.text();
        const response = await app.fetch(
          new Request(request.url, { method: request.method, headers: request.headers, body }),
        );
        const event = deliveredEvent.parse(JSON.parse(body));
        const object = event.data.object;
        const customer = object.object === "customer" ? (object.id ?? null) : object.customer;
        deliveries.push({ type: event.type, customer, status: response.status });
        return response;
      },
    });
    apiURL = `http://127.0.0.1:${server.port}`;
    service = createBillingService({
      db: f.db,
      apiURL,
      stripe: { client: counted, work: webhookWork },
    });
    // The CLI forwards the account's events, signed with STRIPE_WEBHOOK_SECRET. Its output holds
    // that secret, so it is read only to see that the listener is ready, and never printed.
    listener = Bun.spawn(
      [
        "stripe",
        "listen",
        "--events",
        [
          "checkout.session.completed",
          "checkout.session.expired",
          "checkout.session.async_payment_succeeded",
          "checkout.session.async_payment_failed",
          "customer.subscription.created",
          "customer.subscription.updated",
          "customer.subscription.deleted",
          "customer.subscription.paused",
          "customer.subscription.resumed",
          "customer.subscription.trial_will_end",
          "invoice.paid",
          "invoice.payment_failed",
        ].join(","),
        "--forward-to",
        `${apiURL}/api/webhooks/stripe`,
      ],
      {
        env: { ...process.env, STRIPE_API_KEY: secretKey },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      },
    );
    const reader = listener.stderr.getReader();
    let output = "";
    const ready = (async () => {
      while (!output.includes("Ready!")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("stripe listen exited before it was ready.");
        output += new TextDecoder().decode(value);
      }
      // Keep draining, so the listener never blocks on a full pipe.
      void (async () => {
        while (!(await reader.read()).done);
      })();
    })();
    await Promise.race([
      ready,
      Bun.sleep(30_000).then(() => {
        throw new Error("stripe listen was not ready within 30 seconds.");
      }),
    ]);
  }, minute);

  afterAll(async () => {
    listener?.kill();
    await server?.stop(true);
    // Deleting a clock deletes its customers, with their subscriptions and invoices.
    const deleted = await Promise.allSettled(
      clocks.map((id) => stripe.testHelpers.testClocks.del(id)),
    );
    expect(deleted.filter((result) => result.status === "rejected").length).toBe(0);
  });

  const row = async () => (await readOrganizationBilling(f.db, f.orgA))!;

  async function addMember(userId: string) {
    await f.db.insert(user).values({ id: userId, name: userId, email: `${userId}@example.com` });
    await f.db
      .insert(member)
      .values({ id: `${userId}-member`, userId, organizationId: f.orgA, role: "member" });
  }

  async function ownerScope() {
    await f.verifyEmails();
    return {
      ...scopeFixture(),
      userId: "alice",
      organizationId: f.orgA,
      repositories: await createRepositories(f.db).forSession(
        { userId: "alice", organizationId: f.orgA },
        { allowLocked: true },
      ),
    };
  }

  /**
   * Organization A (2 members) with its trial row, a test clock frozen at the real time, and a
   * Stripe customer on that clock, stored on the row as an earlier billing setup would store it.
   */
  async function workspace(name: string) {
    await ensureOrganizationBilling(f.db, f.orgA);
    const created = await stripe.testHelpers.testClocks.create({
      frozen_time: seconds(new Date()),
      name: `substrate sandbox: ${name}`,
    });
    clocks.push(created.id);
    let now = fromSeconds(created.frozen_time);
    const customer = await stripe.customers.create({
      name: "Sandbox Test Org",
      email: "sandbox-owner@example.com",
      test_clock: created.id,
      metadata: { organization_id: f.orgA, substrate_test: "1" },
    });
    customers.push(customer.id);
    await publish(await storeStripeCustomer(f.db, f.orgA, customer.id));
    const sessions = async () =>
      (await stripe.checkout.sessions.list({ customer: customer.id, limit: 10 })).data;
    return {
      customerId: customer.id,
      now: () => now,
      /** Moves the clock to `to` and waits until Stripe has done everything due by then. */
      async advance(to: Date) {
        await stripe.testHelpers.testClocks.advance(created.id, { frozen_time: seconds(to) });
        const clock = await eventually(
          "the test clock to be ready",
          () => stripe.testHelpers.testClocks.retrieve(created.id),
          (clock) => clock.status === "ready" || clock.status === "internal_failure",
          5 * minute,
        );
        expect(clock.status).toBe("ready");
        now = fromSeconds(clock.frozen_time);
      },
      /** What the loop does for the organization at the clock's time, when it is due. */
      async provision() {
        const due = await stripeBillingWork(f.db, now, { limit: 50 });
        const found = due.find((entry) => entry.organizationId === f.orgA);
        if (found) await work.provision(found);
        return found;
      },
      /** The owner opens our session endpoint; returns its kind and the Checkout it made, if any. */
      async open() {
        const opened = await service.openSession(await ownerScope());
        if (!opened.success) throw new Error(`openSession failed: ${JSON.stringify(opened)}`);
        const listed = await sessions();
        const session =
          opened.data.kind === "checkout"
            ? listed.find((session) => session.url === opened.data.url)
            : listed[0];
        // Check the association without printing either sensitive URL on failure.
        if (opened.data.kind === "checkout" && !session)
          throw new Error("Checkout URL did not match any listed customer session.");
        return { kind: opened.data.kind, url: opened.data.url, session: session! };
      },
      sessions,
      /**
       * Waits until a person completed the Checkout at `url` (it is written to the Checkout file),
       * then until its webhook brought the new subscription to our row.
       */
      async complete(session: Stripe.Checkout.Session) {
        writeFileSync(checkoutFile, session.url!);
        console.info(`Complete the Stripe Checkout whose URL is in ${checkoutFile}`);
        const done = await eventually(
          "a person to complete Checkout",
          async () => {
            const { status, subscription } = await stripe.checkout.sessions.retrieve(session.id);
            return { status, subscription };
          },
          (current) => current.status === "complete",
          20 * minute,
        );
        const subscriptionId = z.string().parse(done.subscription);
        await eventually(
          "the new subscription on the row",
          row,
          (b) => b.stripeSubscriptionId === subscriptionId,
        );
        return subscriptionId;
      },
      /** Attaches a test payment method and makes it the customer's default, as the portal does. */
      async useCard(paymentMethod: string) {
        const attached = await stripe.paymentMethods.attach(paymentMethod, {
          customer: customer.id,
        });
        await stripe.customers.update(customer.id, {
          invoice_settings: { default_payment_method: attached.id },
        });
        return attached.id;
      },
      subscriptions: async () =>
        (await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 10 })).data,
      /** Waits until a webhook brought the row to what `done` expects. */
      synced: (what: string, done: (billing: Awaited<ReturnType<typeof row>>) => boolean) =>
        eventually(`the row to show ${what}`, row, done),
    };
  }

  const handoff = () => desktopHandoffURL(billingReturnPath, apiURL);

  test(
    "concurrent owner setup requests share one managed no-card Checkout, and retries reuse it",
    async () => {
      const w = await workspace("setup session");
      const [first, concurrent] = await Promise.all([w.open(), w.open()]);
      expect(concurrent.session.id).toBe(first.session.id);
      expect(first.kind).toBe("checkout");
      expect(sessionFacts(first.session)).toMatchObject({
        mode: "subscription",
        status: "open",
        managed_payments: { enabled: true },
        payment_method_collection: "if_required",
        // The trial covers the first period: nothing is due now.
        amount_total: 0,
        client_reference_id: f.orgA,
        metadata: { organization_id: f.orgA },
        success_url: handoff(),
        cancel_url: handoff(),
      });
      const lines = await stripe.checkout.sessions.listLineItems(first.session.id);
      expect(lines.data.map((line) => [line.price?.id, line.quantity])).toEqual([[seatPriceId, 2]]);
      // Opening setup again must not invalidate a usable link issued to another request.
      const second = await w.open();
      expect(second.session.id).toBe(first.session.id);
      expect((await stripe.checkout.sessions.retrieve(first.session.id)).status).toBe("open");
      expect((await w.sessions()).length).toBe(1);
      // An actually expired attempt advances to a new, durable Stripe generation.
      await stripe.checkout.sessions.expire(first.session.id);
      const replacement = await w.open();
      expect(replacement.session.id).not.toBe(first.session.id);
      // Nothing changed in our row or in Stripe until the owner completes it.
      expect(await row()).toMatchObject({ stripeSubscriptionId: null, subscriptionStatus: null });
      expect(await w.subscriptions()).toEqual([]);
      expect(billingNotice(await row(), new Date())).toMatchObject({
        state: "trial",
        billingSetUp: false,
      });
    },
    caseTimeoutMs,
  );

  test(
    "with less than Stripe's 48-hour minimum left, or after the trial, Checkout collects a card and charges now",
    async () => {
      const w = await workspace("card session");
      const setTrialEnd = (trialEndsAt: Date) =>
        f.db
          .update(organizationBilling)
          .set({ trialEndsAt })
          .where(eq(organizationBilling.organizationId, f.orgA));
      // 50 hours left: Stripe accepts our trial end, so the setup still asks for no card.
      await setTrialEnd(new Date(Date.now() + 50 * hour));
      expect(sessionFacts((await w.open()).session)).toMatchObject({
        payment_method_collection: "if_required",
        amount_total: 0,
      });
      for (const left of [47 * hour, -day]) {
        await setTrialEnd(new Date(Date.now() + left));
        const { kind, session } = await w.open();
        expect(kind).toBe("checkout");
        expect(sessionFacts(session)).toMatchObject({
          managed_payments: { enabled: true },
          payment_method_collection: "always",
          amount_subtotal: 1600,
        });
      }
    },
    caseTimeoutMs,
  );

  test.skipIf(!manual)(
    "A, E, F, B, H, I, K: completed setup trials with our trial end; a card converts it; renewal, seats and a cancellation follow; Checkout starts anew",
    async () => {
      const w = await workspace("setup lifecycle");
      const { trialEndsAt } = await row();
      // A: the owner completes billing setup without a card.
      const setup = await w.open();
      const subscriptionId = await w.complete(setup.session);
      const set = await w.synced(
        "the trialing subscription",
        (b) => b.subscriptionStatus === "trialing",
      );
      const [subscription] = await w.subscriptions();
      expect(subscription).toMatchObject({
        id: subscriptionId,
        managed_payments: { enabled: true },
        status: "trialing",
        default_payment_method: null,
        trial_end: seconds(trialEndsAt!),
        trial_settings: { end_behavior: { missing_payment_method: "pause" } },
      });
      expect(subscription!.items.data.map((item) => [item.price.id, item.quantity])).toEqual([
        [seatPriceId, 2],
      ]);
      expect(set).toMatchObject({
        stripeSeats: 2,
        trialEndsAt: fromSeconds(subscription!.trial_end!),
      });
      expect(billingNotice(set, w.now())).toMatchObject({ state: "trial", billingSetUp: true });
      // Setup is done: the owner gets the portal, never a second Checkout.
      expect((await w.open()).kind).toBe("portal");

      // E: a card added in the trial converts it at the end; the first invoice is paid, with tax.
      await w.useCard("pm_card_visa");
      await w.advance(new Date(trialEndsAt!.getTime() + 2 * hour));
      const converted = await w.synced(
        "the converted subscription, paid",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      expect(converted.stripeSubscriptionId).toBe(subscriptionId);
      const [paid] = (
        await stripe.invoices.list({ subscription: subscriptionId, status: "paid", limit: 1 })
      ).data;
      expect(paid).toMatchObject({ billing_reason: "subscription_cycle", subtotal: 1600 });
      expect(paid!.amount_paid).toBeGreaterThanOrEqual(1600);
      const firstPeriodEnd = converted.currentPeriodEnd!;

      // F: a renewal keeps it active and moves the period end.
      await w.advance(new Date(firstPeriodEnd.getTime() + 2 * hour));
      const renewed = await w.synced(
        "the next period",
        (b) => b.currentPeriodEnd!.getTime() > firstPeriodEnd.getTime(),
      );
      expect(billingAccess(renewed, w.now()).state).toBe("active");

      // B: a new member adds a seat with a proration on the managed subscription.
      await addMember("carol");
      await w.provision();
      expect((await row()).stripeSeats).toBe(3);
      const preview = await stripe.invoices.createPreview({
        customer: w.customerId,
        subscription: subscriptionId,
      });
      expect(
        preview.lines.data.some(
          (line) =>
            line.parent?.subscription_item_details?.proration ||
            line.parent?.invoice_item_details?.proration,
        ),
      ).toBe(true);
      await f.db.delete(member).where(eq(member.userId, "carol"));
      await w.provision();
      expect((await row()).stripeSeats).toBe(2);

      // H: cancel at the period end (as the portal does); locked 30 days after it ends.
      await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
      const scheduled = await w.synced("the scheduled cancellation", (b) => b.cancelAtPeriodEnd);
      await w.advance(new Date(scheduled.currentPeriodEnd!.getTime() + minute));
      const canceled = await w.synced(
        "the ended subscription",
        (b) => b.subscriptionStatus === "canceled",
      );
      expect(billingAccess(canceled, w.now())).toMatchObject({
        state: "locked",
        lockedAt: canceled.subscriptionEndedAt,
        deletionDueAt: new Date(canceled.subscriptionEndedAt!.getTime() + 30 * day),
      });

      // I: a canceled subscription cannot resume: card Checkout makes a new managed one.
      const again = await w.open();
      expect(again.kind).toBe("checkout");
      expect(sessionFacts(again.session)).toMatchObject({
        payment_method_collection: "always",
        managed_payments: { enabled: true },
      });
      const replacement = await w.complete(again.session);
      expect(replacement).not.toBe(subscriptionId);
      expect(
        billingAccess(
          await w.synced("the new subscription", (b) => b.subscriptionStatus === "active"),
          w.now(),
        ).state,
      ).toBe("active");

      // K: the purge release cancels it and keeps the customer and its invoices.
      await work.releaseBillingForPurge(f.orgA);
      const released = await w.subscriptions();
      expect(released.map(({ id }) => id).sort()).toEqual([subscriptionId, replacement].sort());
      expect(released.every(({ status }) => status === "canceled")).toBe(true);
      expect((await stripe.customers.retrieve(w.customerId)).deleted).toBeUndefined();
      expect(
        (await stripe.invoices.list({ customer: w.customerId, limit: 10 })).data.length,
      ).toBeGreaterThan(0);
    },
    manualCaseTimeoutMs,
  );

  test.skipIf(!manual)(
    "C, D, L: a setup trial without a card pauses and locks for 7 days; paying resumes it; complimentary cancels it and un-marking starts a fresh setup",
    async () => {
      const w = await workspace("pause and resume");
      const { trialEndsAt } = await row();
      const subscriptionId = await w.complete((await w.open()).session);
      await w.advance(new Date(trialEndsAt!.getTime() + minute));
      const paused = await w.synced(
        "a paused subscription",
        (b) => b.subscriptionStatus === "paused",
      );
      expect(billingAccess(paused, w.now())).toMatchObject({
        state: "locked",
        deletionDueAt: new Date(paused.trialEndsAt!.getTime() + 7 * day),
      });
      // Prove the hosted portal itself resumes the same managed subscription, not an API stand-in.
      const portal = await w.open();
      expect(portal.kind).toBe("portal");
      writeFileSync(checkoutFile, portal.url);
      console.info(`Resume the paused subscription in the Stripe portal in ${checkoutFile}`);
      const resumed = await eventually(
        "the portal to resume the subscription, paid",
        row,
        (b) => b.subscriptionStatus === "active" && b.everPaid,
        20 * minute,
      );
      expect(resumed.stripeSubscriptionId).toBe(subscriptionId);
      expect((await stripe.subscriptions.retrieve(subscriptionId)).managed_payments).toEqual({
        enabled: true,
      });

      // L: complimentary cancels the live subscription; un-marking needs a new setup.
      await markComplimentary(f.db, f.orgA, { until: null, note: "Sandbox partner" });
      await w.provision();
      const marked = await row();
      expect(marked.subscriptionStatus).toBe("canceled");
      expect(billingAccess(marked, w.now()).state).toBe("complimentary");
      // Exactly the cancellation's real Stripe timestamp, not a delayed test fixture.
      await unmarkComplimentary(f.db, f.orgA, marked.subscriptionEndedAt!);
      const unmarked = await row();
      expect(unmarked).toMatchObject({
        stripeSubscriptionId: subscriptionId,
        subscriptionStatus: null,
      });
      expect(billingNotice(unmarked, new Date())).toMatchObject({
        state: "trial",
        billingSetUp: false,
      });
      const freshSetup = await w.open();
      expect(sessionFacts(freshSetup.session)).toMatchObject({
        payment_method_collection: "if_required",
        amount_total: 0,
      });
      const freshId = await w.complete(freshSetup.session);
      expect(freshId).not.toBe(subscriptionId);
      expect(await stripe.subscriptions.retrieve(freshId)).toMatchObject({
        status: "trialing",
        trial_end: seconds(unmarked.trialEndsAt!),
        managed_payments: { enabled: true },
      });
    },
    manualCaseTimeoutMs,
  );

  test.skipIf(!manual)(
    "G: a failed renewal of a managed subscription is past due and open; when Stripe's retries run out it cancels and locks for 30 days",
    async () => {
      const w = await workspace("failed payment");
      const { trialEndsAt } = await row();
      const subscriptionId = await w.complete((await w.open()).session);
      await w.useCard("pm_card_visa");
      await w.advance(new Date(trialEndsAt!.getTime() + 2 * hour));
      const paid = await w.synced(
        "the paid subscription",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      // The customer's card now declines. A managed subscription takes the customer's default.
      await w.useCard("pm_card_chargeCustomerFail");
      await w.advance(new Date(paid.currentPeriodEnd!.getTime() + 2 * hour));
      const pastDue = await w.synced(
        "a past-due subscription",
        (b) => b.subscriptionStatus === "past_due",
      );
      expect(billingAccess(pastDue, w.now())).toMatchObject({ state: "past_due", open: true });
      let advances = 0;
      while (
        (await stripe.subscriptions.retrieve(subscriptionId)).status !== "canceled" &&
        advances < 12
      ) {
        await w.advance(new Date(w.now().getTime() + 3 * day));
        advances++;
      }
      const canceled = await w.synced(
        "the subscription Stripe canceled",
        (b) => b.subscriptionStatus === "canceled",
      );
      const [invoice] = (await stripe.invoices.list({ subscription: subscriptionId, limit: 1 }))
        .data;
      console.info(
        `G: canceled after ${advances} clock advances of 3 days, ${invoice!.attempt_count} payment attempts`,
      );
      expect(billingAccess(canceled, w.now())).toMatchObject({
        state: "locked",
        deletionDueAt: new Date(canceled.subscriptionEndedAt!.getTime() + 30 * day),
      });
    },
    manualCaseTimeoutMs,
  );

  test.skipIf(!manual)(
    "an abandoned setup keeps the workspace open for the trial, locks it at the trial end, and card Checkout opens it again",
    async () => {
      const w = await workspace("abandoned setup");
      const { trialEndsAt } = await row();
      // The owner closes billing setup without completing it.
      await w.open();
      expect(billingAccess(await row(), new Date(trialEndsAt!.getTime() - minute)).state).toBe(
        "trial",
      );
      // The trial ends with no subscription at all: our row alone locks it.
      await f.db
        .update(organizationBilling)
        .set({ trialEndsAt: new Date(Date.now() - minute) })
        .where(eq(organizationBilling.organizationId, f.orgA));
      const ended = await row();
      expect(billingAccess(ended, new Date())).toMatchObject({
        state: "locked",
        deletionDueAt: new Date(ended.trialEndsAt!.getTime() + 7 * day),
      });
      expect(await w.subscriptions()).toEqual([]);
      const subscribe = await w.open();
      expect(sessionFacts(subscribe.session)).toMatchObject({
        payment_method_collection: "always",
        managed_payments: { enabled: true },
      });
      const subscriptionId = await w.complete(subscribe.session);
      const active = await w.synced(
        "the paid subscription",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      expect(active.stripeSubscriptionId).toBe(subscriptionId);
      expect(billingAccess(active, new Date()).state).toBe("active");
    },
    manualCaseTimeoutMs,
  );

  test("J: real events reached our route, verified, named their customer, and converged; every subscription was managed", async () => {
    const byType = Map.groupBy(deliveries, (delivery) => delivery.type);
    console.info(
      "J: deliveries",
      Object.fromEntries([...byType].map(([type, list]) => [type, list.length])),
      "sync reads",
      Object.fromEntries(
        Map.groupBy(syncs, (sync) => sync.reads)
          .entries()
          .map(([reads, list]) => [reads, list.length]),
      ),
    );
    expect(deliveries.length).toBeGreaterThan(0);
    expect(deliveries.filter((delivery) => delivery.status !== 200)).toEqual([]);
    const handled = manual
      ? [
          "checkout.session.completed",
          "customer.subscription.created",
          "customer.subscription.updated",
          "customer.subscription.deleted",
          "customer.subscription.paused",
          "customer.subscription.resumed",
          "customer.subscription.trial_will_end",
          "invoice.paid",
          "invoice.payment_failed",
        ]
      : [];
    for (const type of handled) {
      const arrived = byType.get(type) ?? [];
      expect({ type, arrived: arrived.length > 0 }).toEqual({ type, arrived: true });
      expect(arrived.filter((delivery) => !delivery.customer)).toEqual([]);
    }
    expect(syncs.filter((sync) => !sync.ok)).toEqual([]);
    const relevantSyncs = syncs.filter((sync) => customers.includes(sync.customerId));
    // Matched customers converge in 2–4 reads; rows removed by later cases take zero.
    // Automated cases only expire Checkout sessions; that event does not trigger a sync.
    if (manual) expect(relevantSyncs.some((sync) => sync.synced)).toBe(true);
    for (const sync of relevantSyncs) {
      if (sync.synced) expect(sync.reads).toBeGreaterThanOrEqual(2);
      else expect(sync.reads).toBe(0);
      expect(sync.reads).toBeLessThanOrEqual(4);
    }
    const subscriptions = (
      await Promise.all(
        customers.map(
          async (customer) =>
            (await stripe.subscriptions.list({ customer, status: "all", limit: 10 })).data,
        ),
      )
    ).flat();
    if (manual) expect(subscriptions.length).toBeGreaterThan(0);
    expect(subscriptions.filter((subscription) => !subscription.managed_payments?.enabled)).toEqual(
      [],
    );
  });
});
