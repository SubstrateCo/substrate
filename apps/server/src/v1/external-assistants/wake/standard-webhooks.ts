import { wakeEventName } from "@substrate/contracts/external-assistants";

import { createHash, createHmac } from "node:crypto";

/*
 * Standard Webhooks (https://www.standardwebhooks.com/), as MCP event deliveries use it: the
 * client supplies the secret, `whsec_` and the base64 of 24 to 64 random bytes, and every request
 * is signed with HMAC-SHA256 over `webhook-id.webhook-timestamp.body`.
 */

const secretPattern = /^whsec_([A-Za-z0-9+/]+={0,2})$/;

/** The signing key in a `whsec_` secret; null when the secret is not one the spec allows. */
export function signingKey(secret: string): Buffer | null {
  const encoded = secretPattern.exec(secret)?.[1];
  if (!encoded) return null;
  const key = Buffer.from(encoded, "base64");
  // Node skips characters it cannot decode; only canonical base64 is accepted.
  if (key.toString("base64") !== encoded) return null;
  return key.length >= 24 && key.length <= 64 ? key : null;
}

/**
 * The Standard Webhooks headers of one request. Each attempt is signed again with a new
 * timestamp, so a retry passes the receiver's freshness window; `id` stays the same.
 */
export function standardWebhookHeaders(secret: string, id: string, body: string, now = Date.now()) {
  const key = signingKey(secret);
  if (!key) throw new TypeError("The subscription secret is not a Standard Webhooks secret.");
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature.toString("base64")}`,
  };
}

/**
 * The ID of an assistant's subscription to `assistant.wake` at `url`: deterministic over
 * (principal, callback URL, event name, canonical-JSON arguments), so a renewal and a restart
 * name the same subscription. The event takes no arguments, so they are always `{}`. A routing
 * handle only: no method accepts it as input.
 */
export function eventSubscriptionId(assistantId: string, url: string) {
  const key = JSON.stringify([assistantId, url, wakeEventName, {}]);
  return `sub_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

/**
 * The `eventId` of a wake, also its `webhook-id`: one per waiting wake (a channel and an item),
 * kept across its retries. It comes from the server's own delivery ID, random and header-safe, so
 * it is not derived from any upstream value and two subscriptions never share one.
 */
export const wakeEventId = (deliveryId: string) => `evt_${deliveryId.replaceAll("-", "")}`;
