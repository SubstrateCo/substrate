import { trialExpiryDelay } from "./trial-expiry";
import { expect, test } from "bun:test";

test("a cached trial expires with elapsed time even when the client clock differs", () => {
  const notice = {
    state: "trial" as const,
    trialEndsAt: "2026-12-08T12:01:00.000Z",
    serverNow: "2026-12-08T12:00:00.000Z",
    billingSetUp: false,
  };
  expect(trialExpiryDelay(notice, 100, 30_100)).toBe(30_000);
  expect(trialExpiryDelay(notice, 100, 60_100)).toBe(0);
  expect(trialExpiryDelay({ ...notice, state: "complimentary" }, 100, 60_100)).toBeNull();
  expect(trialExpiryDelay({ ...notice, state: "active" }, 100, 60_100)).toBeNull();
});
