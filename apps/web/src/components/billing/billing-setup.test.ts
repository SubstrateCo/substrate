import type { BillingNotice } from "@substrate/contracts/billing";

import { billingActionLabel, requestBillingSetup, takeBillingSetup } from "./billing-setup";
import { expect, test } from "bun:test";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    setItem: (key: string, value: string) => void items.set(key, value),
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
  };
}

const notice = (change: Partial<BillingNotice> = {}): BillingNotice => ({
  state: "trial",
  trialEndsAt: "2026-12-22T00:00:00.000Z",
  billingSetUp: false,
  serverNow: "2026-12-08T00:00:00.000Z",
  ...change,
});

test("after creating an organization, its owner gets billing setup once", () => {
  const storage = memoryStorage();
  requestBillingSetup(storage, "org-a");
  const opened = [
    // Billing is not loaded yet: the request waits.
    takeBillingSetup(storage, "org-a", undefined, true),
    // Another workspace has no request.
    takeBillingSetup(storage, "org-b", notice(), true),
    takeBillingSetup(storage, "org-a", notice(), true),
    // Closed or abandoned: it does not open again.
    takeBillingSetup(storage, "org-a", notice(), true),
  ];
  expect(opened).toEqual([false, false, true, false]);
});

test("billing setup never opens for a member who is not the owner, or when there is nothing to set up", () => {
  for (const [owner, state] of [
    [false, notice()],
    [true, notice({ billingSetUp: true })],
    [true, notice({ state: "complimentary" })],
  ] as const) {
    const storage = memoryStorage();
    requestBillingSetup(storage, "org-a");
    expect(takeBillingSetup(storage, "org-a", state, owner)).toBe(false);
    // The request is used up either way.
    expect(storage.getItem("substrate:billing-setup:org-a")).toBeNull();
  }
});

test("the banner offers billing setup until it is done, then the payment method", () => {
  expect(billingActionLabel(notice())).toBe("Set up billing");
  expect(billingActionLabel(notice({ billingSetUp: true }))).toBe("Add payment method");
  expect(billingActionLabel(notice({ state: "past_due", billingSetUp: true }))).toBe(
    "Update payment method",
  );
});
