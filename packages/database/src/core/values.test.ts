import { sameStringSet } from "./values";
import { expect, test } from "bun:test";

test("sameStringSet compares sets accurately regardless of order or duplicate entries", () => {
  expect(sameStringSet([], [])).toBe(true);
  expect(sameStringSet(["a", "b"], ["b", "a"])).toBe(true);
  expect(sameStringSet(["a", "a"], ["a"])).toBe(true);
  expect(sameStringSet(["a", "a"], ["a", "b"])).toBe(false);
  expect(sameStringSet(["a", "b"], ["a", "b", "c"])).toBe(false);
});
