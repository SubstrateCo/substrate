import { sameStringSet, toIsoOrNull } from "./values";
import { expect, test } from "bun:test";

test("toIsoOrNull formats dates and preserves null", () => {
  expect(toIsoOrNull(null)).toBeNull();
  expect(toIsoOrNull(new Date("2026-04-01T12:34:56.789Z"))).toBe("2026-04-01T12:34:56.789Z");
});

test("sameStringSet compares sets accurately regardless of order or duplicate entries", () => {
  expect(sameStringSet([], [])).toBe(true);
  expect(sameStringSet(["a", "b"], ["b", "a"])).toBe(true);
  expect(sameStringSet(["a", "a"], ["a"])).toBe(true);
  expect(sameStringSet(["a", "a"], ["a", "b"])).toBe(false);
  expect(sameStringSet(["a", "b"], ["a", "b", "c"])).toBe(false);
});
