import { nativePushChannelId, type NativePushData } from "@substrate/contracts/notifications/push";
import type { NativePushTarget, PushDelivery } from "@substrate/database/trusted";

import type { Outcome } from "./push-worker";
import { createHash } from "node:crypto";
import { z } from "zod";

/** The Expo Push Service. Requests go to `${apiURL}/send` and `${apiURL}/getReceipts`. */
export const expoPushURL = "https://exp.host/--/api/v2/push";

export interface ExpoPushConfig {
  apiURL: string;
  /** Required by Expo only when the project turns on enhanced push security. */
  accessToken?: string;
}

/** Expo takes at most 100 messages in one send and 1,000 ids in one receipt read. */
export const expoSendLimit = 100;
export const expoReceiptLimit = 1_000;
/** Expo advises reading receipts 15 minutes after the send; it keeps them for 24 hours. */
export const receiptDelayMs = 15 * 60_000;
const receiptLifetimeMs = 24 * 60 * 60_000;
/** A failed receipt read waits this long before the next one. */
const receiptRetryMs = 5 * 60_000;
/** Tickets kept for receipt reads. Older tickets are dropped first when more arrive. */
const pendingLimit = 10_000;

/** A push service keeps only the newest undelivered push of one topic. */
export const topicOf = (tag: string) =>
  createHash("sha256").update(tag).digest("base64url").slice(0, 32);

/** One message of the Expo send request. */
export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: NativePushData;
  sound: "default";
  priority: "high" | "normal";
  ttl: number;
  threadId: string;
  badge?: number;
  collapseId?: string;
  tag?: string;
  channelId?: string;
}

/**
 * The Expo message for one device. Text, link and priority match the Web Push. On iOS the tag
 * becomes the collapse id, so a newer alert of the same conversation or item replaces the older
 * one, and the thread id, which groups them. Android replaces a shown alert by its `tag`; its
 * collapse key is left out because FCM keeps at most four collapse keys per device.
 */
export function expoMessage(target: NativePushTarget, delivery: PushDelivery): ExpoMessage {
  const { title, body, url, tag } = delivery.payload;
  const badge = delivery.badge ?? 0;
  const message: ExpoMessage = {
    to: target.token,
    title,
    body,
    data: { url, tag, badge },
    sound: "default",
    priority: delivery.urgency,
    ttl: 60 * 60,
    threadId: tag,
  };
  if (target.platform === "ios") return { ...message, badge, collapseId: topicOf(tag) };
  return { ...message, tag, channelId: nativePushChannelId };
}

const detailed = z.object({
  status: z.enum(["ok", "error"]),
  details: z.object({ error: z.string().optional() }).loose().optional(),
});
const ticketResponse = z.object({
  data: z.array(detailed.extend({ id: z.string().optional() })),
});
const receiptResponse = z.object({ data: z.record(z.string(), detailed) });

/** What one push ticket or receipt means for its device. */
export function ticketOutcome(ticket: z.output<typeof detailed>): Outcome {
  if (ticket.status === "ok") return "sent";
  const error = ticket.details?.error;
  if (error === "DeviceNotRegistered") return "gone";
  if (error === "MessageRateExceeded") return "retry";
  return "rejected";
}

// A type alias, not an interface, so `fetch` accepts it as a header record.
type ExpoHeaders = {
  accept: string;
  "content-type": string;
  authorization?: string;
};

/** The part of `fetch` the sender uses, so tests can serve a fake Expo. */
export type ExpoFetch = (
  url: string,
  init: { method: "POST"; headers: ExpoHeaders; body: string; signal: AbortSignal },
) => Promise<Response>;

/** What a failed request means for all of its messages. */
const requestOutcome = (status: number): Outcome =>
  status === 429 || status >= 500 ? "retry" : "rejected";

function chunks<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    result.push(items.slice(start, start + size));
  return result;
}

/**
 * Sends native pushes through Expo and reads their receipts later, to forget devices that Apple
 * or Google no longer deliver to. Tickets wait in memory: after a restart their receipts are not
 * read, and the next push to a dead device finds it again.
 */
export function createExpoPush(deps: {
  config: ExpoPushConfig;
  forget: (token: string) => Promise<void>;
  now: () => number;
  fetch?: ExpoFetch;
}) {
  const { config, forget, now } = deps;
  const request = deps.fetch ?? fetch;
  const headers: ExpoHeaders = { accept: "application/json", "content-type": "application/json" };
  if (config.accessToken) headers.authorization = `Bearer ${config.accessToken}`;
  const pending = new Map<string, { token: string; sentAt: number }>();
  let receiptsRetryAt = 0;

  const post = (path: "/send" | "/getReceipts", body: ExpoMessage[] | { ids: string[] }) =>
    request(`${config.apiURL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });

  function remember(id: string, token: string) {
    pending.set(id, { token, sentAt: now() });
    if (pending.size > pendingLimit) pending.delete(pending.keys().next().value!);
  }

  /** Sends one request of at most `expoSendLimit` messages; one outcome per message, in order. */
  async function sendChunk(messages: ExpoMessage[]): Promise<Outcome[]> {
    let response: Response;
    try {
      response = await post("/send", messages);
    } catch {
      return messages.map(() => "retry");
    }
    if (response.status !== 200) return messages.map(() => requestOutcome(response.status));
    const parsed = ticketResponse.safeParse(await response.json().catch(() => null));
    if (!parsed.success || parsed.data.data.length !== messages.length)
      return messages.map(() => "retry");
    return parsed.data.data.map((ticket, index) => {
      if (ticket.status === "ok" && ticket.id) remember(ticket.id, messages[index]!.to);
      return ticketOutcome(ticket);
    });
  }

  return {
    /** Sends the messages in as few requests as Expo allows; one outcome per message, in order. */
    async send(messages: ExpoMessage[]): Promise<Outcome[]> {
      const outcomes: Outcome[] = [];
      for (const chunk of chunks(messages, expoSendLimit))
        outcomes.push(...(await sendChunk(chunk)));
      return outcomes;
    },

    /**
     * Reads the receipts of tickets sent at least 15 minutes ago and forgets each device that is
     * no longer registered. A ticket leaves the list once its receipt is read or Expo has none.
     * Returns when the next receipts are due, or undefined when no ticket waits.
     */
    async checkReceipts(): Promise<number | undefined> {
      const at = now();
      for (const [id, ticket] of pending)
        if (ticket.sentAt + receiptLifetimeMs <= at) pending.delete(id);
      const due = [...pending].filter(([, ticket]) => ticket.sentAt + receiptDelayMs <= at);
      if (due.length && at >= receiptsRetryAt) {
        for (const chunk of chunks(due, expoReceiptLimit)) {
          let receipts: Map<string, z.output<typeof detailed>>;
          try {
            const response = await post("/getReceipts", { ids: chunk.map(([id]) => id) });
            const parsed = receiptResponse.safeParse(
              response.status === 200 ? await response.json().catch(() => null) : null,
            );
            if (!parsed.success) throw new Error("Expo receipts are unavailable.");
            receipts = new Map(Object.entries(parsed.data.data));
          } catch {
            receiptsRetryAt = at + receiptRetryMs;
            break;
          }
          for (const [id, ticket] of chunk) {
            pending.delete(id);
            const receipt = receipts.get(id);
            if (receipt && ticketOutcome(receipt) === "gone") await forget(ticket.token);
          }
        }
      }
      let next: number | undefined;
      for (const ticket of pending.values())
        next = Math.min(
          next ?? Infinity,
          Math.max(ticket.sentAt + receiptDelayMs, receiptsRetryAt),
        );
      return next;
    },
  };
}

export type ExpoPush = ReturnType<typeof createExpoPush>;
