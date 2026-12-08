/**
 * Billing against a real Stripe sandbox: our adapter's requests, our reading of Stripe's answers,
 * our webhook route and sync, and the access state we derive. Opt-in and slow (minutes): run it
 * with `bun run test:stripe-sandbox`, which sets STRIPE_SANDBOX_E2E=1. It needs a test-mode key
 * (STRIPE_SECRET_KEY), the seat price (STRIPE_SEAT_PRICE_ID), the `stripe listen` signing secret
 * (STRIPE_WEBHOOK_SECRET) and the Stripe CLI on the PATH. It refuses a live key.
 *
 * Each case runs on its own Stripe test clock, so trials, renewals and retries pass in seconds.
 * Our adapter creates customers without a clock, so each case creates its customer on the clock
 * and stores it on the billing row first; provisioning adopts a stored customer as it adopts one
 * from a lost write. Rows change only through our webhook route (`stripe listen` forwards real,
 * signed events to it) or through the provisioning the loop runs, never through a direct sync.
 * Deleting the clocks at the end deletes their customers.
 */
import { billingAccess, billingReturnPath } from "@substrate/contracts/billing";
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

import { member, user } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { createStripeBilling } from "../../integrations/stripe/client";
import type { StripeBilling } from "../../integrations/stripe/types";
import type { CommittedPublisher } from "../../shared/committed";
import { scopeFixture } from "../../test-support";
import { createBillingService } from "./service";
import { createStripeBillingWork } from "./stripe-billing";
import { createStripeWebhookRoutes } from "./webhook-routes";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { AsyncLocalStorage } from "node:async_hooks";
import Stripe from "stripe";
import { z } from "zod";

const enabled = process.env.STRIPE_SANDBOX_E2E === "1";
// The placeholder only lets a skipped run collect the suite; it never reaches Stripe.
const secretKey = enabled ? (process.env.STRIPE_SECRET_KEY ?? "") : "sk_test_skipped";
if (enabled && !/^(sk|rk)_test_\w+$/.test(secretKey))
  throw new Error("The Stripe sandbox spec runs only with a test-mode key (sk_test_ or rk_test_).");

const minute = 60_000;
const day = 24 * 60 * minute;
const caseTimeoutMs = 15 * minute;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const fromSeconds = (value: number) => new Date(value * 1000);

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

describe.skipIf(!enabled)("Stripe sandbox", () => {
  const f = setupDatabase();
  const seatPriceId = process.env.STRIPE_SEAT_PRICE_ID ?? "";
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  const stripe = new Stripe(secretKey, { maxNetworkRetries: 2 });
  const client = createStripeBilling({ secretKey, webhookSecret, seatPriceId });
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
  const syncs: { reads: number; ok: boolean }[] = [];
  const webhookWork: typeof work = {
    ...work,
    syncCustomer: (customerId) => {
      const store = { reads: 0 };
      return syncReads.run(store, async () => {
        try {
          const synced = await work.syncCustomer(customerId);
          syncs.push({ reads: store.reads, ok: true });
          return synced;
        } catch (error) {
          syncs.push({ reads: store.reads, ok: false });
          throw error;
        }
      });
    },
  };

  const deliveries: Delivery[] = [];
  const clocks: string[] = [];
  let server: ReturnType<typeof Bun.serve> | undefined;
  let listener: Bun.Subprocess<"ignore", "ignore", "pipe"> | undefined;
  let apiURL = "";
  let service: ReturnType<typeof createBillingService>;

  beforeAll(async () => {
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
    listener = Bun.spawn(["stripe", "listen", "--forward-to", `${apiURL}/api/webhooks/stripe`], {
      env: { ...process.env, STRIPE_API_KEY: secretKey },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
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
    await Promise.allSettled(clocks.map((id) => stripe.testHelpers.testClocks.del(id)));
  });

  const row = async () => (await readOrganizationBilling(f.db, f.orgA))!;

  async function addMember(userId: string) {
    await f.db.insert(user).values({ id: userId, name: userId, email: `${userId}@example.com` });
    await f.db
      .insert(member)
      .values({ id: `${userId}-member`, userId, organizationId: f.orgA, role: "member" });
  }

  /**
   * Organization A (2 members) with its trial row, a test clock frozen at the real time, and a
   * Stripe customer on that clock, stored on the row as provisioning would store it.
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
    await publish(await storeStripeCustomer(f.db, f.orgA, customer.id));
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
        if (found) await work.provision(found, now);
        return found;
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

  test(
    "A: provisioning creates one trialing subscription without a card, and running again creates nothing",
    async () => {
      const w = await workspace("A provisioning");
      const trialEndsAt = (await row()).trialEndsAt!;
      const [due] = await stripeBillingWork(f.db, w.now(), { limit: 50 });
      // Two instances that read the same row, then a retry from that stale read.
      const concurrent = await Promise.allSettled([
        work.provision(due!, w.now()),
        work.provision(due!, w.now()),
      ]);
      await work.provision(due!, w.now());
      console.info(
        "A: concurrent provisioning",
        concurrent.map((result) => (result.status === "fulfilled" ? "ok" : String(result.reason))),
      );

      const subscriptions = await w.subscriptions();
      expect(subscriptions).toHaveLength(1);
      const [subscription] = subscriptions;
      expect(subscription).toMatchObject({
        status: "trialing",
        default_payment_method: null,
        trial_end: seconds(trialEndsAt),
        trial_settings: { end_behavior: { missing_payment_method: "pause" } },
      });
      expect(subscription!.items.data.map((item) => [item.price.id, item.quantity])).toEqual([
        [seatPriceId, 2],
      ]);
      const stored = await row();
      expect(stored).toMatchObject({
        stripeCustomerId: w.customerId,
        stripeSubscriptionId: subscription!.id,
        subscriptionStatus: "trialing",
        stripeSeats: 2,
        trialEndsAt: fromSeconds(subscription!.trial_end!),
      });
      expect(billingAccess(stored, w.now()).state).toBe("trial");
      // Provisioned: the loop has nothing more to do for the organization.
      expect(await w.provision()).toBeUndefined();

      // Our customer call: a retry with the same key returns the first customer.
      const organizationId = `sandbox-${crypto.randomUUID()}`;
      const key = `substrate-sandbox-customer-${organizationId}`;
      const input = { organizationId, name: "Sandbox Test Org", email: "sandbox@example.com" };
      const first = await client.createCustomer(input, key);
      try {
        expect(await client.createCustomer(input, key)).toBe(first);
        expect(await stripe.customers.retrieve(first)).toMatchObject({
          name: "Sandbox Test Org",
          metadata: { organization_id: organizationId },
        });
      } finally {
        await stripe.customers.del(first);
      }
    },
    caseTimeoutMs,
  );

  test(
    "C, D: a trial that ends without a card pauses and locks for 7 days; paying resumes the same subscription",
    async () => {
      const w = await workspace("C/D pause and resume");
      await w.provision();
      const { stripeSubscriptionId, trialEndsAt } = await row();
      await w.advance(new Date(trialEndsAt!.getTime() + minute));
      const paused = await w.synced(
        "a paused subscription",
        (b) => b.subscriptionStatus === "paused",
      );
      expect(paused).toMatchObject({ stripeSubscriptionId, trialEndsAt });
      expect(billingAccess(paused, w.now())).toMatchObject({
        state: "locked",
        open: false,
        lockedAt: trialEndsAt,
        deletionDueAt: new Date(trialEndsAt!.getTime() + 7 * day),
      });
      // A paused trial goes to the portal, where the owner adds a card and starts it.
      const session = await service.openSession(await ownerScope());
      expect(session).toMatchObject({ success: true, data: { kind: "portal" } });

      await w.useCard("pm_card_visa");
      await stripe.subscriptions.resume(stripeSubscriptionId!, {
        billing_cycle_anchor: { type: "now" },
        payment_behavior: "resume_on_payment_success",
      });
      const resumed = await w.synced(
        "the resumed subscription, paid",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      expect(resumed.stripeSubscriptionId).toBe(stripeSubscriptionId);
      expect(resumed.currentPeriodEnd!.getTime()).toBeGreaterThan(w.now().getTime() + 27 * day);
      expect(billingAccess(resumed, w.now())).toMatchObject({ state: "active", open: true });
    },
    caseTimeoutMs,
  );

  test(
    "E, F, B, H, I: a card added in the trial converts it, renewals and seats follow, a cancellation locks for 30 days, and Checkout starts anew",
    async () => {
      const w = await workspace("E/F/B/H/I lifecycle");
      await w.provision();
      const { stripeSubscriptionId, trialEndsAt } = await row();
      const card = await w.useCard("pm_card_visa");

      // E: the trial converts at its end and the first invoice (2 seats x 7.00) is paid.
      await w.advance(new Date(trialEndsAt!.getTime() + 2 * 60 * minute));
      const converted = await w.synced(
        "the converted subscription, paid",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      expect(converted.stripeSubscriptionId).toBe(stripeSubscriptionId);
      const invoices = await stripe.invoices.list({ customer: w.customerId, limit: 10 });
      expect(
        invoices.data.filter((invoice) => invoice.status === "paid" && invoice.amount_paid > 0),
      ).toMatchObject([{ amount_paid: 1400, billing_reason: "subscription_cycle" }]);
      const firstPeriodEnd = converted.currentPeriodEnd!;
      expect(firstPeriodEnd.getTime()).toBeGreaterThan(trialEndsAt!.getTime() + 27 * day);

      // F: a renewal keeps it active and moves the period end.
      await w.advance(new Date(firstPeriodEnd.getTime() + 2 * 60 * minute));
      const renewed = await w.synced(
        "the next period",
        (b) => b.currentPeriodEnd!.getTime() > firstPeriodEnd.getTime(),
      );
      expect(renewed.subscriptionStatus).toBe("active");
      expect(billingAccess(renewed, w.now()).state).toBe("active");

      // B: a new member adds a seat with a proration; the row follows Stripe's quantity.
      await addMember("carol");
      await w.provision();
      expect((await row()).stripeSeats).toBe(3);
      const [seated] = await w.subscriptions();
      expect(seated!.items.data.map((item) => item.quantity)).toEqual([3]);
      const preview = await stripe.invoices.createPreview({
        customer: w.customerId,
        subscription: stripeSubscriptionId!,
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

      // H: the owner cancels at the period end (as the portal does); access stays until then.
      await stripe.subscriptions.update(stripeSubscriptionId!, { cancel_at_period_end: true });
      const scheduled = await w.synced("the scheduled cancellation", (b) => b.cancelAtPeriodEnd);
      expect(billingAccess(scheduled, w.now()).state).toBe("active");
      await w.advance(new Date(scheduled.currentPeriodEnd!.getTime() + minute));
      const canceled = await w.synced(
        "the ended subscription",
        (b) => b.subscriptionStatus === "canceled",
      );
      const [ended] = await w.subscriptions();
      expect(canceled.subscriptionEndedAt).toEqual(fromSeconds(ended!.ended_at!));
      expect(billingAccess(canceled, w.now())).toMatchObject({
        state: "locked",
        lockedAt: canceled.subscriptionEndedAt,
        deletionDueAt: new Date(canceled.subscriptionEndedAt!.getTime() + 30 * day),
      });

      // I: a canceled subscription cannot resume, so the owner gets Checkout for the seats.
      const session = await service.openSession(await ownerScope());
      expect(session).toMatchObject({ success: true, data: { kind: "checkout" } });
      const [checkout] = (await stripe.checkout.sessions.list({ customer: w.customerId, limit: 1 }))
        .data;
      expect(checkout).toMatchObject({
        mode: "subscription",
        client_reference_id: f.orgA,
        success_url: desktopHandoffURL(billingReturnPath, apiURL),
        cancel_url: desktopHandoffURL(billingReturnPath, apiURL),
      });
      const lines = await stripe.checkout.sessions.listLineItems(checkout!.id);
      expect(lines.data.map((line) => [line.price?.id, line.quantity])).toEqual([[seatPriceId, 2]]);
      // Completing Checkout makes a new subscription; Part 3 completes the hosted page itself.
      const replacement = await stripe.subscriptions.create({
        customer: w.customerId,
        items: [{ price: seatPriceId, quantity: 2 }],
        default_payment_method: card,
        metadata: { organization_id: f.orgA },
      });
      const followed = await w.synced(
        "the new subscription",
        (b) => b.stripeSubscriptionId === replacement.id,
      );
      expect(followed.subscriptionStatus).toBe("active");
      expect(billingAccess(followed, w.now()).state).toBe("active");
    },
    caseTimeoutMs,
  );

  test(
    "G: a failed renewal is past due and open; when Stripe's retries run out it cancels and locks for 30 days",
    async () => {
      const w = await workspace("G failed payment");
      await w.provision();
      const { stripeSubscriptionId, trialEndsAt } = await row();
      await w.useCard("pm_card_visa");
      await w.advance(new Date(trialEndsAt!.getTime() + 2 * 60 * minute));
      const paid = await w.synced(
        "the paid subscription",
        (b) => b.subscriptionStatus === "active" && b.everPaid,
      );
      // The card on file now declines. The subscription saved the first card as its own
      // default, which wins over the customer's, so the new card replaces both.
      const failing = await w.useCard("pm_card_chargeCustomerFail");
      await stripe.subscriptions.update(stripeSubscriptionId!, {
        default_payment_method: failing,
      });

      await w.advance(new Date(paid.currentPeriodEnd!.getTime() + 2 * 60 * minute));
      const pastDue = await w.synced(
        "a past-due subscription",
        (b) => b.subscriptionStatus === "past_due",
      );
      expect(billingAccess(pastDue, w.now())).toMatchObject({ state: "past_due", open: true });

      const started = Date.now();
      let advances = 0;
      while ((await w.subscriptions())[0]!.status !== "canceled" && advances < 12) {
        await w.advance(new Date(w.now().getTime() + 3 * day));
        advances++;
      }
      const canceled = await w.synced(
        "the subscription Stripe canceled",
        (b) => b.subscriptionStatus === "canceled",
      );
      const [ended] = await w.subscriptions();
      const [invoice] = (
        await stripe.invoices.list({ subscription: stripeSubscriptionId!, limit: 1 })
      ).data;
      console.info(
        `G: canceled after ${advances} clock advances of 3 days (${Math.round((Date.now() - started) / 1000)} s), ` +
          `${invoice.attempt_count} payment attempts, ${(ended!.ended_at! - seconds(paid.currentPeriodEnd!)) / 86400} days after the renewal`,
      );
      expect(canceled.subscriptionEndedAt).toEqual(fromSeconds(ended!.ended_at!));
      expect(billingAccess(canceled, w.now())).toMatchObject({
        state: "locked",
        lockedAt: canceled.subscriptionEndedAt,
        deletionDueAt: new Date(canceled.subscriptionEndedAt!.getTime() + 30 * day),
      });
    },
    caseTimeoutMs,
  );

  test(
    "K: releasing billing for a purge cancels the live subscription and keeps the customer and its invoices",
    async () => {
      const w = await workspace("K purge release");
      await w.provision();
      const { stripeSubscriptionId } = await row();
      await work.releaseBillingForPurge(f.orgA);
      await work.releaseBillingForPurge(f.orgA);
      expect((await w.subscriptions()).map(({ id, status }) => ({ id, status }))).toEqual([
        { id: stripeSubscriptionId!, status: "canceled" },
      ]);
      const customer = await stripe.customers.retrieve(w.customerId);
      expect(customer.deleted).toBeUndefined();
      expect(
        (await stripe.invoices.list({ customer: w.customerId, limit: 10 })).data.length,
      ).toBeGreaterThan(0);
    },
    caseTimeoutMs,
  );

  test(
    "L: marking an organization complimentary cancels its subscription; unmarking it provisions a fresh trial",
    async () => {
      const w = await workspace("L complimentary");
      await w.provision();
      const { stripeSubscriptionId: first } = await row();
      await markComplimentary(f.db, f.orgA, { until: null, note: "Sandbox partner" });
      await w.provision();
      const marked = await row();
      expect(marked).toMatchObject({ stripeSubscriptionId: first, subscriptionStatus: "canceled" });
      expect(billingAccess(marked, w.now()).state).toBe("complimentary");

      // A day later. The trial's idempotency key names its end; un-marking in the second the
      // organization was created would name the first trial's end and replay that subscription.
      await w.advance(new Date(w.now().getTime() + day));
      await unmarkComplimentary(f.db, f.orgA, w.now());
      await w.provision();
      const unmarked = await row();
      const subscriptions = await w.subscriptions();
      const fresh = subscriptions.find((subscription) => subscription.id !== first);
      expect(subscriptions.map(({ status }) => status).toSorted()).toEqual([
        "canceled",
        "trialing",
      ]);
      expect(unmarked).toMatchObject({
        stripeSubscriptionId: fresh!.id,
        subscriptionStatus: "trialing",
        trialEndsAt: fromSeconds(fresh!.trial_end!),
      });
      expect(billingAccess(unmarked, w.now()).state).toBe("trial");
    },
    caseTimeoutMs,
  );

  test("J: real events reached our route, verified, named their customer, and converged within the read limit", async () => {
    const handled = [
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "customer.subscription.paused",
      "customer.subscription.resumed",
      "customer.subscription.trial_will_end",
      "invoice.paid",
      "invoice.payment_failed",
    ];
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
    expect(deliveries.filter((delivery) => delivery.status !== 200)).toEqual([]);
    for (const type of handled) {
      const arrived = byType.get(type) ?? [];
      expect({ type, arrived: arrived.length > 0 }).toEqual({ type, arrived: true });
      expect(arrived.filter((delivery) => !delivery.customer)).toEqual([]);
    }
    expect(syncs.filter((sync) => !sync.ok)).toEqual([]);
  });
});
