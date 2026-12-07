import { inboxReasons } from "./inbox.ts";
import { z } from "zod";

const id = z.uuid();

export const wakeEventName = "assistant.wake";

// IDs only, never content: the assistant reads content through its tools, with its owner's access.
export const wakeEvent = z.strictObject({
  assistantId: id,
  itemId: id,
  reason: z.enum(inboxReasons),
  conversationId: id.optional(),
  threadId: id.optional(),
  messageId: id.optional(),
  entityId: id.optional(),
});
export type WakeEvent = z.infer<typeof wakeEvent>;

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
