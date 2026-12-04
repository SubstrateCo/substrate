import type { Emoji } from "@substrate/contracts/messaging/emoji";

import { findEmoji } from "./emoji-data";
import { preferences, usePreference } from "@/lib/device-preferences";

const quickReactionCount = 3;
export const defaultQuickReactions = ["😂", "👍", "🙌"] as const;

export function normalizeQuickReactions(values: string[]): string[] {
  const picked: string[] = [];
  for (let slot = 0; slot < quickReactionCount; slot++) {
    const value = values[slot];
    if (value && findEmoji(value) && !picked.includes(value)) picked.push(value);
    else picked.push("");
  }
  const spare = defaultQuickReactions.filter((emoji) => !picked.includes(emoji));
  return picked.map((emoji) => emoji || spare.shift()!);
}

export function replaceQuickReaction(current: string[], slot: number, emoji: string): string[] {
  const next = [...current];
  const existing = next.indexOf(emoji);
  if (existing !== -1) next[existing] = next[slot]!;
  next[slot] = emoji;
  return next;
}

export function setQuickReactions(next: string[]) {
  const valid = normalizeQuickReactions(next);
  // The defaults are stored as no value, so a later change to the defaults reaches everyone.
  preferences.quickReactions.write(valid.join() === defaultQuickReactions.join() ? [] : valid);
}

export function useQuickReactions(): Emoji[] {
  const stored = usePreference(preferences.quickReactions);
  return normalizeQuickReactions(stored).map((emoji) => findEmoji(emoji)!);
}
