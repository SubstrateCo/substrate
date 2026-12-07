import {
  externalMcpUrl,
  wakeEvent,
  wakeEventName,
  wakeTestEvent,
  wakeTestEventName,
  type WakeDeliveryKind,
  type WakeDeliveryStatus,
  type WakeEvent,
  type WakeTestEvent,
} from "@substrate/contracts/external-assistants";
import type { WakeOutcome, WakeToSend } from "@substrate/database/external-assistants";

/** One wake on the wire. Never log any part of it: the URL and the headers hold credentials. */
export interface WakeRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** A wake body is IDs only; this bound keeps it so. */
export const wakeBodyLimit = 1024;

/** The credential headers of each channel kind. MCP events add their signature here. */
const credentials: Record<
  WakeDeliveryKind,
  ((secret: string, body: string) => Record<string, string>) | null
> = {
  webhook: (secret) => ({ authorization: `Bearer ${secret}` }),
  // The MCP Events slice signs the body with the subscription secret.
  mcp_event: null,
};

function request(
  kind: WakeDeliveryKind,
  url: string,
  secret: string,
  event: string,
  body: WakeEvent | WakeTestEvent,
  delivery: { id: string; attempt: number },
): WakeRequest | null {
  const sign = credentials[kind];
  if (!sign) return null;
  const text = JSON.stringify(body);
  if (Buffer.byteLength(text) > wakeBodyLimit) throw new Error("A wake body is over its limit.");
  return {
    url,
    headers: {
      ...sign(secret, text),
      "content-type": "application/json",
      "substrate-event": event,
      "substrate-delivery": delivery.id,
      "substrate-attempt": String(delivery.attempt),
    },
    body: text,
  };
}

/**
 * The request for a claimed wake: the `wakeEvent` contract, with the item's references and the
 * assistant's MCP URL. Null for a kind the server cannot send yet.
 */
export function wakeRequest(
  wake: WakeToSend,
  secret: string,
  apiURL: string,
  delivery: { id: string; attempt: number },
): WakeRequest | null {
  const { sourceRef } = wake.item;
  const body = wakeEvent.parse({
    assistantId: wake.assistantId,
    mcpUrl: externalMcpUrl(apiURL, wake.assistantId),
    itemId: wake.item.id,
    reason: wake.item.reason,
    conversationId: sourceRef.conversationId,
    threadId: sourceRef.threadId,
    messageId: sourceRef.messageId,
    entityId: sourceRef.entityId,
  });
  return request(wake.kind, wake.url, secret, wakeEventName, body, delivery);
}

/** The owner's test wake: it names no item, so the routine finds nothing new and stops. */
export function wakeTestRequest(
  target: { id: string; url: string; assistantId: string },
  secret: string,
  apiURL: string,
): WakeRequest {
  const body = wakeTestEvent.parse({
    assistantId: target.assistantId,
    mcpUrl: externalMcpUrl(apiURL, target.assistantId),
    test: true,
  });
  // A webhook test: the kind is always webhook here.
  return request("webhook", target.url, secret, wakeTestEventName, body, {
    id: crypto.randomUUID(),
    attempt: 1,
  })!;
}

/**
 * What an HTTP status means for a wake: 2xx sent; 410 the channel is gone; 401, 403 and 404 the
 * receiver refused the key (or no longer knows the routine); 429 and 5xx a retry; anything else,
 * redirects included, rejected.
 */
export function wakeOutcomeOf(status: number): Exclude<WakeOutcome, "skipped"> {
  if (status >= 200 && status < 300) return "sent";
  if (status === 410) return "gone";
  if (status === 401 || status === 403 || status === 404) return "refused";
  if (status === 429 || status >= 500) return "retry";
  return "rejected";
}

/** The status a test shows: a retry is a failure the owner sees at once. */
export const testStatusOf = (outcome: Exclude<WakeOutcome, "skipped">): WakeDeliveryStatus =>
  outcome === "retry" ? "failed" : outcome;
