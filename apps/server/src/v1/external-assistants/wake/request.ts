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

import { eventSubscriptionId, standardWebhookHeaders, wakeEventId } from "./standard-webhooks";

/** One wake on the wire. Never log any part of it: the URL and the headers hold credentials. */
export interface WakeRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** A wake body is IDs only; this bound keeps it so. */
export const wakeBodyLimit = 1024;

type WakeData = WakeEvent | WakeTestEvent;

/** An MCP event delivery's body: one event, with no replay cursor. */
interface McpEventEnvelope {
  eventId: string;
  name: string;
  timestamp: string;
  data: WakeData;
  cursor: null;
}

/** One wake to one channel: the waiting wake's ID, this attempt, and where the event comes from. */
interface Delivery {
  id: string;
  attempt: number;
  assistantId: string;
  /** When the work arrived: the event's occurrence time. */
  occurredAt: Date;
}

/**
 * Each channel kind's body and credential headers. A webhook gets the event itself and its key as
 * a bearer token. An MCP event subscription gets the MCP event envelope, signed per Standard
 * Webhooks with the subscription's secret; `eventId` and `webhook-id` are the same server ID.
 */
const kinds: Record<
  WakeDeliveryKind,
  {
    body: (event: string, data: WakeData, delivery: Delivery) => WakeData | McpEventEnvelope;
    headers: (
      secret: string,
      body: string,
      url: string,
      delivery: Delivery,
    ) => Record<string, string>;
  }
> = {
  webhook: {
    body: (_event, data) => data,
    headers: (secret) => ({ authorization: `Bearer ${secret}` }),
  },
  mcp_event: {
    body: (event, data, delivery) => ({
      eventId: wakeEventId(delivery.id),
      name: event,
      timestamp: delivery.occurredAt.toISOString(),
      data,
      // assistant.wake has no replay: the inbox holds the work, so a missed event loses nothing.
      cursor: null,
    }),
    headers: (secret, body, url, delivery) => ({
      ...standardWebhookHeaders(secret, wakeEventId(delivery.id), body),
      "x-mcp-subscription-id": eventSubscriptionId(delivery.assistantId, url),
    }),
  },
};

function request(
  kind: WakeDeliveryKind,
  url: string,
  secret: string,
  event: string,
  data: WakeEvent | WakeTestEvent,
  delivery: Delivery,
): WakeRequest {
  const format = kinds[kind];
  const text = JSON.stringify(format.body(event, data, delivery));
  if (Buffer.byteLength(text) > wakeBodyLimit) throw new Error("A wake body is over its limit.");
  return {
    url,
    headers: {
      ...format.headers(secret, text, url, delivery),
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
 * assistant's MCP URL. Built for each attempt, so each is signed at its own time.
 */
export function wakeRequest(
  wake: WakeToSend,
  secret: string,
  apiURL: string,
  delivery: { id: string; attempt: number },
): WakeRequest {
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
  return request(wake.kind, wake.url, secret, wakeEventName, body, {
    ...delivery,
    assistantId: wake.assistantId,
    occurredAt: wake.item.createdAt,
  });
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
    assistantId: target.assistantId,
    occurredAt: new Date(),
  });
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
