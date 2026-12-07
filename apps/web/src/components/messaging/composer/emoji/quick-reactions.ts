import type { Emoji } from "@substrate/contracts/messaging/emoji";
import {
  defaultQuickReactions,
  findEmoji,
  normalizeQuickReactions,
} from "@substrate/contracts/messaging/quick-reactions";

import { preferences, usePreference } from "@/lib/device-preferences";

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

export function setQuickReactions(next: string[]) {
  const valid = normalizeQuickReactions(next);
  // The defaults are stored as no value, so a later change to the defaults reaches everyone.
  preferences.quickReactions.write(valid.join() === defaultQuickReactions.join() ? [] : valid);
}

export function useQuickReactions(): Emoji[] {
  const stored = usePreference(preferences.quickReactions);
  return normalizeQuickReactions(stored).map((emoji) => findEmoji(emoji)!);
}
