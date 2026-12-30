import { createServiceResult } from "../../shared/service-result";
import { createStripeBilling, seatSubscription, stripeFailure } from "./client";
import { StripeCheckoutPendingError, StripeSignatureError } from "./types";
import { expect, spyOn, test } from "bun:test";
import Stripe from "stripe";

const item = (id: string, price: string, quantity: number) => ({
  id,
  price: { id: price },
  quantity,
  current_period_end: 1_800_000_000,
});

test("portal sessions select Substrate's configuration instead of the shared account default", async () => {
  const sdk = new Stripe("sk_test_offline");
  // SAFETY: the adapter reads only the returned URL.
  const create = spyOn(sdk.billingPortal.sessions, "create").mockResolvedValue({
    url: "https://billing.stripe.com/p/session/offline",
  } as Stripe.Response<Stripe.BillingPortal.Session>);
  const stripe = createStripeBilling(
    {
      secretKey: "sk_test_offline",
      webhookSecret: "whsec_offline",
      seatPriceId: "price_seat",
      portalConfigurationId: "bpc_substrate",
    },
    sdk,
  );
  expect(
    await stripe.portal({ customerId: "cus_substrate", returnURL: "https://api.example.test" }),
  ).toBe("https://billing.stripe.com/p/session/offline");
  expect(create).toHaveBeenCalledWith({
    customer: "cus_substrate",
    return_url: "https://api.example.test",
    configuration: "bpc_substrate",
  });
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
  const logs: unknown[][] = [];
  const { stripe, created } = recordedCheckout([], (...entry) => logs.push(entry));
  created.mockRejectedValue(rejection);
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
  expect(result).toEqual({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "The operation is unavailable. Please try again." },
  });
});

test("an unexpected webhook verifier failure reaches the caller unchanged", async () => {
  const { sdk, stripe } = recordedCheckout();
  const failure = new Error("Verifier unavailable");
  spyOn(sdk.webhooks, "constructEventAsync").mockRejectedValueOnce(failure);
  expect(await stripe.event("{}", "signature").catch((error: Error) => error)).toBe(failure);
});

test.each([
  [
    "an invalid signature",
    '{"id":"evt_1","type":"invoice.paid","data":{"object":{}}}',
    "whsec_wrong",
  ],
  ["correctly signed malformed JSON", '{"id":', "whsec_offline"],
] as const)("a webhook with %s is rejected as invalid input", async (_case, payload, secret) => {
  const { sdk, stripe } = recordedCheckout();
  const signature = await sdk.webhooks.generateTestHeaderStringAsync({ payload, secret });
  expect(await stripe.event(payload, signature).catch((error: Error) => error)).toBeInstanceOf(
    StripeSignatureError,
  );
});

test("a malformed Stripe subscription customer produces a generic service failure", async () => {
  const malformed = Object.assign(subscription([]), { customer: {} });
  const result = await createServiceResult(() => undefined)(async () =>
    seatSubscription(malformed, "price_seat"),
  );
  expect(result).toEqual({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "The operation is unavailable. Please try again." },
  });
});

test("provider error messages cannot log Checkout, portal, or payment client secrets", () => {
  const failure = stripeFailure(
    "checkout.sessions.create",
    new Stripe.errors.StripeInvalidRequestError({
      message:
        "Checkout https://checkout.stripe.com/c/pay/cs_test_fixture#fixture portal https://billing.stripe.com/p/session/fixture?secret=fixture payment pi_fixture_secret_fixture",
    }),
  );
  expect(failure.message).not.toContain("cs_test_fixture");
  expect(failure.message).not.toContain("secret=fixture");
  expect(failure.message).not.toContain("pi_fixture_secret_fixture");
});

/** The adapter on an SDK whose Checkout calls are recorded. */
function recordedCheckout(open: string[] = [], log?: Parameters<typeof createStripeBilling>[2]) {
  const sdk = new Stripe("sk_test_offline");
  const created = spyOn(sdk.checkout.sessions, "create").mockResolvedValue(
    // SAFETY: the adapter reads only the session's status and URL.
    {
      url: "https://checkout.stripe.com/c/pay/cs_test_new",
      status: "open",
    } as Stripe.Response<Stripe.Checkout.Session>,
  );
  const listed = spyOn(sdk.checkout.sessions, "list").mockResolvedValue(
    // SAFETY: Checkout selection reads only these session fields.
    {
      data: open.map((id) => ({
        id,
        status: "open",
        mode: "subscription",
        metadata: { organization_id: "org_1" },
      })),
    } as never,
  );
  const expired = spyOn(sdk.checkout.sessions, "expire").mockResolvedValue(
    // SAFETY: the adapter does not read the expired session.
    {} as Stripe.Response<Stripe.Checkout.Session>,
  );
  const stripe = createStripeBilling(
    { secretKey: "sk_test_offline", webhookSecret: "whsec_offline", seatPriceId: "price_seat" },
    sdk,
    log,
  );
  // SAFETY: the adapter reads only data; this customer has no subscriptions.
  const subscriptions = spyOn(sdk.subscriptions, "list").mockResolvedValue({ data: [] } as never);
  return { stripe, created, listed, expired, subscriptions, sdk };
}
const checkoutInput = {
  customerId: "cus_1",
  organizationId: "org_1",
  seats: 3,
  returnURL: "https://api.example.test/desktop/open?path=%2Fbilling-locked",
};

/** A provider page selected by its last record, not by the number of reads. */
function historyPage<T extends { id: string }>(records: T[], startingAfter?: string) {
  const start = startingAfter ? records.findIndex(({ id }) => id === startingAfter) + 1 : 0;
  if (startingAfter && start === 0) throw new Error("Unknown history cursor");
  return { data: records.slice(start, start + 100), has_more: start + 100 < records.length };
}

function endedHistory(count: number) {
  return Array.from({ length: count }, (_, index) =>
    subscription([], { id: `sub_ended_${index}`, status: "canceled" }),
  );
}

test.each([0, 100, 101])(
  "subscription history returns all %s records, including the live subscription used by purge",
  async (count) => {
    const r = recordedCheckout();
    const records = endedHistory(Math.max(0, count - 1));
    if (count) records.push(subscription([], { id: "sub_live" }));
    r.subscriptions.mockImplementation(
      (params) =>
        // SAFETY: the adapter consumes only these list fields and the subscription fixture.
        Promise.resolve(historyPage(records, params?.starting_after)) as never,
    );
    const result = await r.stripe.subscriptions("cus_1");
    expect(result.map(({ id }) => id)).toEqual(records.map(({ id }) => id));
    expect(result.filter(({ status }) => status === "active").map(({ id }) => id)).toEqual(
      count ? ["sub_live"] : [],
    );
    expect(r.subscriptions).toHaveBeenCalledTimes(count > 100 ? 2 : 1);
    if (count > 100)
      expect(r.subscriptions).toHaveBeenLastCalledWith({
        customer: "cus_1",
        status: "all",
        limit: 100,
        expand: ["data.latest_invoice"],
        starting_after: "sub_ended_99",
      });
  },
);

test("Checkout is fenced by an active subscription behind 100 ended subscriptions", async () => {
  const r = recordedCheckout();
  const records = [...endedHistory(100), subscription([], { id: "sub_live" })];
  r.subscriptions.mockImplementation(
    (params) =>
      // SAFETY: the adapter consumes only these list fields and subscription status.
      Promise.resolve(historyPage(records, params?.starting_after)) as never,
  );
  expect(
    await r.stripe.checkout({ ...checkoutInput, trialEnd: null }).catch((error: Error) => error),
  ).toBeInstanceOf(StripeCheckoutPendingError);
  expect(r.created).not.toHaveBeenCalled();
  expect(r.subscriptions).toHaveBeenCalledTimes(2);
});

test("Checkout exhausts ended subscriptions before allowing a new subscription", async () => {
  const r = recordedCheckout();
  r.subscriptions.mockImplementation(
    (params) =>
      // SAFETY: the adapter consumes only these list fields and subscription status.
      Promise.resolve(historyPage(endedHistory(101), params?.starting_after)) as never,
  );
  expect(await r.stripe.checkout({ ...checkoutInput, trialEnd: null })).toBe(
    "https://checkout.stripe.com/c/pay/cs_test_new",
  );
  expect(r.subscriptions).toHaveBeenCalledTimes(2);
  expect(r.created).toHaveBeenCalledTimes(1);
});

test.each([0, 1, 100, 101])(
  "paid history finds a positive invoice after %s zero-value invoices",
  async (zeros) => {
    const r = recordedCheckout();
    const records = [
      ...Array.from({ length: zeros }, (_, index) => ({ id: `in_zero_${index}`, amount_paid: 0 })),
      { id: "in_paid", amount_paid: 500 },
    ];
    const invoices = spyOn(r.sdk.invoices, "list").mockImplementation(
      (params) =>
        // SAFETY: the adapter reads only list fields and amount_paid.
        Promise.resolve(historyPage(records, params?.starting_after)) as never,
    );
    expect(await r.stripe.hasPaidInvoice("cus_1")).toBe(true);
    expect(invoices).toHaveBeenCalledTimes(zeros >= 100 ? 2 : 1);
    if (zeros >= 100)
      expect(invoices).toHaveBeenLastCalledWith({
        customer: "cus_1",
        status: "paid",
        limit: 100,
        starting_after: "in_zero_99",
      });
  },
);

test.each([0, 100, 101])(
  "paid history returns false only after exhausting %s zero-value invoices",
  async (count) => {
    const r = recordedCheckout();
    const records = Array.from({ length: count }, (_, index) => ({
      id: `in_zero_${index}`,
      amount_paid: 0,
    }));
    const invoices = spyOn(r.sdk.invoices, "list").mockImplementation(
      (params) =>
        // SAFETY: the adapter reads only list fields and amount_paid.
        Promise.resolve(historyPage(records, params?.starting_after)) as never,
    );
    expect(await r.stripe.hasPaidInvoice("cus_1")).toBe(false);
    expect(invoices).toHaveBeenCalledTimes(count > 100 ? 2 : 1);
  },
);

test("Checkout recovers the latest matching session beyond unrelated sessions", async () => {
  const r = recordedCheckout();
  const url = "https://checkout.stripe.com/c/pay/cs_test_existing";
  const session = {
    id: "cs_existing",
    mode: "subscription",
    status: "open",
    metadata: { organization_id: "org_1" },
    url,
  };
  // SAFETY: Checkout reads only the session and pagination fields below.
  r.listed
    .mockResolvedValueOnce({
      data: [{ ...session, id: "cs_other", metadata: { organization_id: "other" } }],
      has_more: true,
    } as never)
    .mockResolvedValueOnce({ data: [session], has_more: true } as never);
  expect(
    await r.stripe.checkout({
      ...checkoutInput,
      trialEnd: null,
      incompleteSubscriptionId: "sub_pending",
    }),
  ).toBe(url);
  expect(r.listed.mock.calls[1]?.[0]).toMatchObject({
    customer: "cus_1",
    subscription: "sub_pending",
    starting_after: "cs_other",
  });
  expect(r.listed).toHaveBeenCalledTimes(2);
});

test("a cyclic subscription cursor cannot clear the Checkout fence", async () => {
  const r = recordedCheckout();
  for (const id of ["sub_a", "sub_b", "sub_a"]) {
    // SAFETY: the Checkout fence reads only list fields and subscription status.
    r.subscriptions.mockResolvedValueOnce({
      data: [{ id, status: "canceled" }],
      has_more: true,
    } as never);
  }
  const request = r.stripe.checkout({ ...checkoutInput, trialEnd: null });
  expect(await request.catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("cursor"),
  });
  expect(r.created).not.toHaveBeenCalled();
});

test("positive history decisions stop before requesting an unnecessary continuation", async () => {
  const r = recordedCheckout();
  // SAFETY: the Checkout fence reads only list fields and subscription status.
  r.subscriptions.mockResolvedValue({
    data: [subscription([], { id: "sub_live" })],
    has_more: true,
  } as never);
  // SAFETY: paid history reads only list fields and amount_paid.
  const invoices = spyOn(r.sdk.invoices, "list").mockResolvedValue({
    data: [{ id: "in_paid", amount_paid: 500 }],
    has_more: true,
  } as never);
  expect(await r.stripe.hasPaidInvoice("cus_1")).toBe(true);
  expect(
    await r.stripe.checkout({ ...checkoutInput, trialEnd: null }).catch((error: Error) => error),
  ).toBeInstanceOf(StripeCheckoutPendingError);
  expect(invoices).toHaveBeenCalledTimes(1);
  expect(r.subscriptions).toHaveBeenCalledTimes(1);
  expect(r.created).not.toHaveBeenCalled();
});

test.each(["subscriptions", "invoices", "checkout"] as const)(
  "a failed %s continuation cannot become a complete or negative history answer",
  async (operation) => {
    const r = recordedCheckout();
    const failure = new Error("Stripe continuation unavailable");
    // SAFETY: these are the list and record fields consumed by the adapter.
    r.subscriptions
      .mockResolvedValueOnce({ data: endedHistory(100), has_more: true } as never)
      .mockRejectedValueOnce(failure);
    // SAFETY: paid history reads only list fields and amount_paid.
    spyOn(r.sdk.invoices, "list")
      .mockResolvedValueOnce({
        data: Array.from({ length: 100 }, (_, index) => ({
          id: `in_zero_${index}`,
          amount_paid: 0,
        })),
        has_more: true,
      } as never)
      .mockRejectedValueOnce(failure);
    const requests = {
      subscriptions: () => r.stripe.subscriptions("cus_1"),
      invoices: () => r.stripe.hasPaidInvoice("cus_1"),
      checkout: () => r.stripe.checkout({ ...checkoutInput, trialEnd: null }),
    };
    const request = requests[operation]();
    expect(await request.catch((error: Error) => error)).toBe(failure);
    expect(r.created).not.toHaveBeenCalled();
  },
);

test("billing setup is a managed Checkout that asks for no card and trials until our trial end, then pauses", async () => {
  const { stripe, created } = recordedCheckout();
  const trialEnd = new Date(1_800_000_000_000);
  expect(await stripe.checkout({ ...checkoutInput, trialEnd })).toBe(
    "https://checkout.stripe.com/c/pay/cs_test_new",
  );
  expect(created.mock.calls[0]?.[0]).toMatchObject({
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

test("a changed setup expires only the latest obsolete attempt before creating its successor", async () => {
  const { stripe, listed, expired, created } = recordedCheckout(["cs_open_1"]);
  await stripe.checkout({ ...checkoutInput, trialEnd: null });
  expect(listed.mock.calls[0]?.[0]).toMatchObject({ customer: "cus_1" });
  expect(expired.mock.calls.map(([id]) => id)).toEqual(["cs_open_1"]);
  expect(created.mock.calls[0]?.[1]?.idempotencyKey).toBe("substrate-checkout-cus_1-cs_open_1");
  expect(expired.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    created.mock.invocationCallOrder[0]!,
  );
});

test("an unknown subscription status is not guessed", () => {
  expect(() => seatSubscription(subscription([], { status: "frozen" }), "price_seat")).toThrow(
    "Unknown Stripe subscription status",
  );
});

test.each(["active", "past_due", "unpaid"] as const)(
  "an unpaid first invoice cannot grant %s access before asynchronous Checkout payment settles",
  (status) => {
    // SAFETY: billing reads only the initial invoice's reason and payment status.
    const invoice = { billing_reason: "subscription_create", status: "open" } as Stripe.Invoice;
    const pending = subscription([], { status, latest_invoice: invoice });
    expect(seatSubscription(pending, "price_seat").status).toBe("incomplete");
  },
);

test.each([
  ["paid first invoice", "active", "subscription_create", "paid"],
  ["trial", "trialing", "subscription_create", "open"],
  ["unpaid renewal", "past_due", "subscription_cycle", "open"],
] as const)("preserves access for a %s", (_case, status, billing_reason, invoiceStatus) => {
  // SAFETY: billing reads only the initial invoice's reason and payment status.
  const invoice = { billing_reason, status: invoiceStatus } as Stripe.Invoice;
  expect(
    seatSubscription(subscription([], { status, latest_invoice: invoice }), "price_seat").status,
  ).toBe(status);
});

test("concurrent adapter instances use one durable attempt key, without expiring each other's session", async () => {
  const r = recordedCheckout();
  const reached = Promise.withResolvers<void>();
  let reads = 0;
  r.listed.mockImplementation(() => {
    const read = async () => {
      if (++reads === 2) reached.resolve();
      await reached.promise;
      return { data: [] };
    };
    // SAFETY: the adapter awaits the list; it never uses the SDK's auto-paging methods.
    return read() as never;
  });
  const other = createStripeBilling(
    { secretKey: "sk_test_offline", webhookSecret: "whsec_offline", seatPriceId: "price_seat" },
    r.sdk,
  );
  await Promise.all([
    r.stripe.checkout({ ...checkoutInput, trialEnd: null }),
    other.checkout({ ...checkoutInput, trialEnd: null }),
  ]);
  expect(r.created.mock.calls.map(([, options]) => options?.idempotencyKey)).toEqual([
    "substrate-checkout-cus_1-first",
    "substrate-checkout-cus_1-first",
  ]);
  expect(r.created.mock.calls[1]?.[0]).toEqual(r.created.mock.calls[0]?.[0]);
  expect(r.created.mock.calls[0]?.[0]?.integration_identifier).toMatch(
    /^substrate-billing-[a-z]{8}$/,
  );
  expect(r.expired).not.toHaveBeenCalled();
});

test("a lost create response recovers the existing open session without creating or expiring another", async () => {
  const r = recordedCheckout();
  await r.stripe.checkout({ ...checkoutInput, trialEnd: null });
  const params = r.created.mock.calls[0]![0]!;
  // SAFETY: these are all the session fields the adapter reads.
  r.listed.mockResolvedValue({
    data: [
      {
        id: "cs_created_before_crash",
        mode: "subscription",
        status: "open",
        url: "https://checkout.stripe.com/c/pay/cs_created_before_crash",
        metadata: params.metadata,
      },
    ],
  } as never);
  expect(await r.stripe.checkout({ ...checkoutInput, trialEnd: null })).toBe(
    "https://checkout.stripe.com/c/pay/cs_created_before_crash",
  );
  expect(r.created).toHaveBeenCalledTimes(1);
  expect(r.expired).not.toHaveBeenCalled();
});

test.each(["expired", "complete"] as const)(
  "a %s prior session, including after cancellation, advances the key using its actual ID",
  async (status) => {
    const r = recordedCheckout();
    // SAFETY: these are all the session fields the adapter reads.
    r.listed.mockResolvedValue({
      data: [
        {
          id: "cs_previous_attempt",
          mode: "subscription",
          status,
          metadata: { organization_id: "org_1" },
        },
      ],
    } as never);
    await r.stripe.checkout({ ...checkoutInput, trialEnd: null });
    expect(r.created.mock.calls[0]?.[1]?.idempotencyKey).toBe(
      "substrate-checkout-cus_1-cs_previous_attempt",
    );
    expect(r.expired).not.toHaveBeenCalled();
  },
);

test("an incomplete subscription recovers only its original open Checkout", async () => {
  const r = recordedCheckout();
  // SAFETY: these are all the session fields the adapter reads.
  r.listed.mockResolvedValue({
    data: [
      {
        id: "cs_incomplete",
        mode: "subscription",
        status: "open",
        url: "https://checkout.stripe.com/c/pay/cs_incomplete",
        metadata: { organization_id: "org_1" },
      },
    ],
  } as never);
  expect(
    await r.stripe.checkout({
      ...checkoutInput,
      trialEnd: null,
      incompleteSubscriptionId: "sub_incomplete",
    }),
  ).toBe("https://checkout.stripe.com/c/pay/cs_incomplete");
  expect(r.listed.mock.calls[0]?.[0]).toMatchObject({ subscription: "sub_incomplete" });
  expect(r.created).not.toHaveBeenCalled();
  expect(r.expired).not.toHaveBeenCalled();
});

test("a subscription that completed after the service's sync prevents a new Checkout", async () => {
  const r = recordedCheckout();
  // SAFETY: the creation fence reads only subscription status.
  r.subscriptions.mockResolvedValue({ data: [{ status: "incomplete" }] } as never);
  let result;
  try {
    result = await r.stripe.checkout({ ...checkoutInput, trialEnd: null });
  } catch (error) {
    result = error;
  }
  expect(result).toBeInstanceOf(StripeCheckoutPendingError);
  expect(r.created).not.toHaveBeenCalled();
});

test("a delayed idempotent response for an expired attempt requires a fresh read, not another create", async () => {
  const r = recordedCheckout();
  // SAFETY: only the response status and URL are read.
  r.created.mockResolvedValue({
    status: "expired",
    url: null,
  } as Stripe.Response<Stripe.Checkout.Session>);
  let result;
  try {
    result = await r.stripe.checkout({ ...checkoutInput, trialEnd: null });
  } catch (error) {
    result = error;
  }
  expect(result).toBeInstanceOf(StripeCheckoutPendingError);
  expect(r.created).toHaveBeenCalledTimes(1);
  expect(r.created.mock.calls[0]?.[1]?.idempotencyKey).toBe("substrate-checkout-cus_1-first");
});

test("a non-Stripe failure is preserved without being logged as a provider failure", async () => {
  const logs: unknown[][] = [];
  const r = recordedCheckout([], (...entry) => logs.push(entry));
  const failure = new Error("Internal timeout: private context");
  r.created.mockRejectedValue(failure);
  expect(
    await r.stripe.checkout({ ...checkoutInput, trialEnd: null }).catch((error: Error) => error),
  ).toBe(failure);
  expect(logs).toEqual([]);
});

test.each(["expired", "complete", "open"] as const)(
  "an expiration conflict permits a replacement only after confirming the old session is expired (%s)",
  async (status) => {
    const r = recordedCheckout(["cs_obsolete"], () => {});
    r.expired.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({ message: "Session is no longer open." }),
    );
    // SAFETY: expiration recovery reads only the retrieved session's status.
    const retrieved = spyOn(r.sdk.checkout.sessions, "retrieve").mockResolvedValue({
      status,
    } as Stripe.Response<Stripe.Checkout.Session>);
    const result = await r.stripe
      .checkout({ ...checkoutInput, trialEnd: null })
      .catch((error: Error) => error);
    expect(retrieved).toHaveBeenCalledWith("cs_obsolete");
    if (status === "expired") {
      expect(result).toBe("https://checkout.stripe.com/c/pay/cs_test_new");
      expect(r.created).toHaveBeenCalledTimes(1);
      expect(r.created.mock.calls[0]?.[1]?.idempotencyKey).toBe(
        "substrate-checkout-cus_1-cs_obsolete",
      );
    } else {
      expect(result).toBeInstanceOf(StripeCheckoutPendingError);
      expect(r.created).not.toHaveBeenCalled();
    }
  },
);

test.each(["expired", "complete", "open"] as const)(
  "an incomplete subscription without a usable original Checkout cannot create a replacement (%s)",
  async (status) => {
    const r = recordedCheckout();
    // SAFETY: original Checkout recovery reads only these selected session fields.
    r.listed.mockResolvedValue({
      data: [
        {
          id: "cs_original",
          mode: "subscription",
          status,
          url: null,
          metadata: { organization_id: "org_1" },
        },
      ],
    } as never);
    const result = await r.stripe
      .checkout({
        ...checkoutInput,
        trialEnd: null,
        incompleteSubscriptionId: "sub_incomplete",
      })
      .catch((error: Error) => error);
    expect(result).toBeInstanceOf(StripeCheckoutPendingError);
    expect(r.created).not.toHaveBeenCalled();
    expect(r.expired).not.toHaveBeenCalled();
  },
);
