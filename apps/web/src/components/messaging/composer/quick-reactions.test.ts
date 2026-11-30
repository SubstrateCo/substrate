import {
  defaultQuickReactions,
  normalizeQuickReactions,
  replaceQuickReaction,
} from "./quick-reactions";
import { expect, test } from "bun:test";

test("stored quick reactions keep valid picks and fill bad slots with unused defaults", () => {
  expect(normalizeQuickReactions([])).toEqual([...defaultQuickReactions]);
  expect(normalizeQuickReactions(["🔥", "👀", "🚀"])).toEqual(["🔥", "👀", "🚀"]);
  expect(normalizeQuickReactions(["👍", "🦄", "👍"])).toEqual(["👍", "😂", "🙌"]);
  expect(normalizeQuickReactions(["🔥"])).toEqual(["🔥", "😂", "👍"]);
});

test("choosing an emoji that is already a quick reaction swaps the two slots", () => {
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 0, "🔥")).toEqual(["🔥", "👍", "🙌"]);
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 0, "🙌")).toEqual(["🙌", "👍", "😂"]);
});
