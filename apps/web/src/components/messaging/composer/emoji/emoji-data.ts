import { emojiCategories, type Emoji } from "@substrate/contracts/messaging/emoji";

import { preferences } from "@/lib/device-preferences";

const emojiByCharacter = new Map(
  emojiCategories.flatMap((category) => category.emojis).map((item) => [item.emoji, item]),
);

export function findEmoji(emoji: string): Emoji | undefined {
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
