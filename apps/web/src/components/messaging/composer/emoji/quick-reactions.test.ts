import { normalizeQuickReactions, replaceQuickReaction } from "./quick-reactions";
import { expect, test } from "bun:test";

test("stored quick reactions show only valid unique picks without filling unused slots", () => {
  expect(normalizeQuickReactions([])).toEqual([]);
  expect(normalizeQuickReactions(["🔥", "👀", "🚀"])).toEqual(["🔥", "👀", "🚀"]);
  expect(normalizeQuickReactions(["👍", "not-an-emoji", "👍"])).toEqual(["👍", "", ""]);
  expect(normalizeQuickReactions(["🔥"])).toEqual(["🔥"]);
});

test("removing a reaction preserves empty slots without restoring defaults", () => {
  expect(normalizeQuickReactions(["", "👍", "", "🔥", "", ""])).toEqual([
    "",
    "👍",
    "",
    "🔥",
    "",
    "",
  ]);
  expect(normalizeQuickReactions(["", "", "", "", "", ""])).toEqual(["", "", "", "", "", ""]);
  expect(replaceQuickReaction(["", "👍", ""], 0, "🔥")).toEqual(["🔥", "👍", ""]);
  expect(replaceQuickReaction(["", "👍", ""], 2, "👍")).toEqual(["", "👍", ""]);
});

test("quick reactions allow six picks and discard extras", () => {
  const six = ["😂", "👍", "🙌", "🔥", "👀", "🚀"];
  expect(normalizeQuickReactions(six)).toEqual(six);
  expect(normalizeQuickReactions([...six, "❤️"])).toEqual(six);
});

test("adding an existing quick reaction does not leave an empty slot", () => {
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 3, "🔥")).toEqual(["😂", "👍", "🙌", "🔥"]);
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 3, "👍")).toEqual(["😂", "👍", "🙌"]);
});

test("choosing an emoji that is already a quick reaction swaps the two slots", () => {
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 0, "🔥")).toEqual(["🔥", "👍", "🙌"]);
  expect(replaceQuickReaction(["😂", "👍", "🙌"], 0, "🙌")).toEqual(["🙌", "👍", "😂"]);
});
