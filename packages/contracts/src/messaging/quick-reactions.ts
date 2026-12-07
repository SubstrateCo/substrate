import { emojiCategories, type Emoji } from "./emoji";

const emojiByCharacter = new Map(
  emojiCategories.flatMap((category) => category.emojis).map((item) => [item.emoji, item]),
);

export function findEmoji(emoji: string): Emoji | undefined {
  return emojiByCharacter.get(emoji);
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
