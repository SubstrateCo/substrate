import { emojiCategories, type Emoji } from "@substrate/contracts/messaging/emoji";

import { createContext, useContext } from "react";

import { preferences, usePreference } from "@/lib/device-preferences";

const emojiByCharacter = new Map(
  emojiCategories.flatMap((category) => category.emojis).map((item) => [item.emoji, item]),
);

function findEmoji(emoji: string): Emoji | undefined {
  return emojiByCharacter.get(emoji);
}

const recentLimit = 8;

export function recentEmojis(): Emoji[] {
  return preferences.recentEmojis.read().flatMap((emoji) => {
    const item = findEmoji(emoji);
    return item ? [item] : [];
  });
}

export function rememberEmoji(emoji: string) {
  const next = [emoji, ...recentEmojis().map((item) => item.emoji)].filter(
    (item, index, all) => all.indexOf(item) === index,
  );
  preferences.recentEmojis.write(next.slice(0, recentLimit));
}

export const quickReactionLimit = 6;
export const defaultQuickReactions = preferences.quickReactions.fallback;

export function normalizeQuickReactions(values: string[]): string[] {
  return values
    .slice(0, quickReactionLimit)
    .map((emoji, index) => (findEmoji(emoji) && values.indexOf(emoji) === index ? emoji : ""));
}

export function replaceQuickReaction(current: string[], slot: number, emoji: string): string[] {
  const next = [...current];
  const existing = next.indexOf(emoji);
  if (!next[slot] && existing !== -1) return next;
  if (existing !== -1) next[existing] = next[slot]!;
  next[slot] = emoji;
  return next;
}

export function setQuickReactions(next: string[]) {
  const valid = normalizeQuickReactions(next);
  preferences.quickReactions.write(valid);
}

export function useQuickReactionSlots(): (Emoji | undefined)[] {
  const stored = usePreference(preferences.quickReactions);
  const normalized = normalizeQuickReactions(stored);
  return Array.from({ length: quickReactionLimit }, (_, slot) => findEmoji(normalized[slot] ?? ""));
}

export const QuickReactions = createContext<Emoji[]>([]);

export function useQuickReactions() {
  return useContext(QuickReactions);
}
