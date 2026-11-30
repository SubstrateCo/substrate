import { lastViewed } from "./last-viewed";
import { expect, it } from "bun:test";

it("reopens the last viewed record while the person can still see it", () => {
  expect(lastViewed("b", ["a", "b"])).toBe("b");
});

it("opens the first record when the last one is gone or was never set", () => {
  expect(lastViewed("deleted", ["a", "b"])).toBe("a");
  expect(lastViewed(undefined, ["a", "b"])).toBe("a");
  expect(lastViewed("a", [])).toBeUndefined();
});
