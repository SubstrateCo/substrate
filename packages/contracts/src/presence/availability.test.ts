import { availabilityChange } from "./availability.ts";
import { expect, test } from "bun:test";

test("manual away expires in one hour or at the local end of today", () => {
  const now = new Date(2026, 11, 2, 14, 30);
  const hour = availabilityChange("hour", now);
  expect(hour.mode).toBe("away");
  expect(new Date(hour.expiresAt!).getTime() - now.getTime()).toBe(3_600_000);
  const today = new Date(availabilityChange("today", now).expiresAt!);
  expect(today.getDate()).toBe(now.getDate());
  expect([today.getHours(), today.getMinutes(), today.getSeconds()]).toEqual([23, 59, 59]);
});

test("persistent choices explicitly clear a previous expiry", () => {
  expect(availabilityChange("away")).toEqual({ mode: "away", expiresAt: null });
  expect(availabilityChange("offline")).toEqual({ mode: "offline", expiresAt: null });
  expect(availabilityChange("automatic")).toEqual({ mode: "automatic", expiresAt: null });
});
