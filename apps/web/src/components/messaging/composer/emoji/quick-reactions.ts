import { emojiCategories, type Emoji } from "@substrate/contracts/messaging/emoji";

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
