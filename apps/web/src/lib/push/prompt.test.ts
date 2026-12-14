import { shouldOfferPush } from "./prompt";
import { expect, test } from "bun:test";

const installed = { desktop: false, standalone: true, dismissed: false, state: "off" as const };

test("only an installed PWA with push off gets the notification offer", () => {
  expect(shouldOfferPush(installed)).toBe(true);
  expect(shouldOfferPush({ ...installed, standalone: false })).toBe(false);
  expect(shouldOfferPush({ ...installed, desktop: true })).toBe(false);
});

test("a dismissed offer does not return on the next launch", () => {
  expect(shouldOfferPush({ ...installed, dismissed: true })).toBe(false);
});

test("push already on, blocked, unsupported, or still loading does not prompt", () => {
  for (const state of ["on", "blocked", "unavailable", "needs-install", undefined] as const)
    expect(shouldOfferPush({ ...installed, state })).toBe(false);
});
