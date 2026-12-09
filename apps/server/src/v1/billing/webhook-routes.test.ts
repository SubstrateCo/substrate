import { success } from "@substrate/contracts/result";

import { createStripeWebhookRoutes } from "./webhook-routes";
import { expect, test } from "bun:test";

test("the webhook passes the exact raw body and signature, and needs the signature header", async () => {
  const received: [string, string][] = [];
  const routes = createStripeWebhookRoutes({
    webhook: async (payload, signature) => {
      received.push([payload, signature]);
      return success({ synced: true });
    },
  });
  // Whitespace and key order are part of what Stripe signed.
  const body = '{ "id": "evt_1",\n  "type": "invoice.paid" }';
  const signed = await routes.request("/", {
    method: "POST",
    headers: { "stripe-signature": "t=1,v1=abc", "content-type": "application/json" },
    body,
  });
  expect(signed.status).toBe(200);
  expect(received).toEqual([[body, "t=1,v1=abc"]]);
  const unsigned = await routes.request("/", { method: "POST", body });
  expect(unsigned.status).toBe(400);
  expect(received).toHaveLength(1);
});
