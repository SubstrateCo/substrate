import { respond, v } from "../../shared/http";
import type { BillingService } from "./service";
import { Hono } from "hono";
import { z } from "zod";

/**
 * Stripe's webhook endpoint. It has no session and no browser origin: the signature over the raw
 * body is its authentication, so the body must be read as text before anything parses it.
 */
export function createStripeWebhookRoutes(service: Pick<BillingService, "webhook">) {
  return new Hono().post(
    "/",
    v("header", z.object({ "stripe-signature": z.string().min(1) })),
    async (c) =>
      respond(
        c,
        await service.webhook(await c.req.text(), c.req.valid("header")["stripe-signature"]),
      ),
  );
}
