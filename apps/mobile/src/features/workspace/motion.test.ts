import { drillInAnimation } from "./motion";
import { expect, test } from "bun:test";

test("Android gets the iOS-style slide and recede, not its default fade", () => {
  expect(drillInAnimation("android", false)).toBe("ios_from_right");
  expect(drillInAnimation("ios", false)).toBe("default");
});

test("reduced motion removes the drill-in on every platform", () => {
  for (const platform of ["ios", "android", "web"] as const)
    expect(drillInAnimation(platform, true)).toBe("none");
});
