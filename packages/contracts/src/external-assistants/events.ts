import { inboxReasons } from "./inbox.ts";
import { z } from "zod";

const id = z.uuid();

export const wakeEventName = "assistant.wake";

// IDs only, never content: the assistant reads content through its tools, with its owner's access.
export const wakeEvent = z.strictObject({
  assistantId: id,
  /** The assistant's MCP URL, so one routine that serves several assistants calls the right one. */
  mcpUrl: z.url(),
  itemId: id,
  reason: z.enum(inboxReasons),
  conversationId: id.optional(),
  threadId: id.optional(),
  messageId: id.optional(),
  entityId: id.optional(),
});
export type WakeEvent = z.infer<typeof wakeEvent>;

/** The owner's test of a wake channel: it names no item. */
export const wakeTestEventName = "assistant.wake.test";
export const wakeTestEvent = z.strictObject({
  assistantId: id,
  mcpUrl: z.url(),
  test: z.literal(true),
});
export type WakeTestEvent = z.infer<typeof wakeTestEvent>;

/**
 * Channels the server sends wakes through. webhook: the owner gives a URL and a sender key, sent
 * as a bearer token. mcp_event: an MCP client's callback, signed with its subscription secret.
 */
export const wakeDeliveryKinds = ["webhook", "mcp_event"] as const;
export type WakeDeliveryKind = (typeof wakeDeliveryKinds)[number];

/**
 * The last outcome of a channel. sent: the receiver accepted a wake. refused: it refused the key
 * (401, 403 or 404). gone: it answered 410. failed: it did not answer or kept failing (429, 5xx,
 * network). rejected: it answered with another status.
 */
export const wakeDeliveryStatuses = ["sent", "refused", "gone", "failed", "rejected"] as const;
export type WakeDeliveryStatus = (typeof wakeDeliveryStatuses)[number];

/** Why the server stopped sending to a channel. gone: 410. refused: the key was refused 3 times. */
export const wakeChannelEndedReasons = ["gone", "refused"] as const;
export type WakeChannelEndedReason = (typeof wakeChannelEndedReasons)[number];

/** Why a signal URL answers 410 Gone. */
export const signalEndedReasons = [
  "credential_replaced",
  "url_replaced",
  "assistant_removed",
] as const;
export type SignalEndedReason = (typeof signalEndedReasons)[number];

/** What the assistant does after its signal URL ended, in plain words. */
export function signalNextStep(reason: SignalEndedReason): string {
  switch (reason) {
    case "credential_replaced":
      return "Your key was replaced. Call configure_receiving with signalUrl true, using your current key, to get a new signal URL, then update your hook.";
    case "url_replaced":
      return "A newer signal URL replaced this one. Use the newest URL, or call configure_receiving with signalUrl true to get a new one, then update your hook.";
    case "assistant_removed":
      return "Your owner removed this assistant. Stop checking this URL and stop calling the server.";
  }
}
