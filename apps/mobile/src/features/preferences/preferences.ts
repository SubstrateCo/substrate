import type { Emoji } from "@substrate/contracts/messaging/emoji";
import {
  defaultQuickReactions,
  findEmoji,
  normalizeQuickReactions,
} from "@substrate/contracts/messaging/quick-reactions";

import { defineDevicePreference, useDevicePreference } from "./device-preference";
import { messagingPreferences } from "@/features/messaging/preferences";
import { z } from "zod";

export type ConversationOpening = "unread" | "latest";

/**
 * Where a conversation opens: its first unread message or the latest. Device-only, as on the web.
 * The conversation screen reads the same store, so a change applies to the next opening.
 */
const conversationOpening = messagingPreferences.conversationOpening;

const quickReactionsPreference = defineDevicePreference("substrate:quick-reactions", {
  schema: z.array(z.string()),
  fallback: [],
});

export function useConversationOpening(): ConversationOpening {
  return useDevicePreference(conversationOpening);
}

export function setConversationOpening(value: ConversationOpening) {
  conversationOpening.write(value);
}

/** The emoji shown first for reacting to a message. Device-only, as on the web. */
export function useQuickReactions(): Emoji[] {
  const stored = useDevicePreference(quickReactionsPreference);
  return normalizeQuickReactions(stored).flatMap((emoji) => {
    const item = findEmoji(emoji);
    return item ? [item] : [];
  });
}

export function setQuickReactions(next: string[]) {
  const valid = normalizeQuickReactions(next);
  // The defaults are stored as no value, so a later change to the defaults reaches everyone.
  quickReactionsPreference.write(valid.join() === defaultQuickReactions.join() ? [] : valid);
}
