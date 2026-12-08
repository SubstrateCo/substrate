import { trialDaysLeft } from "./trial-days";
import { expect, test } from "bun:test";

const now = "2026-12-07T12:00:00.000Z";
const after = (ms: number) => new Date(Date.parse(now) + ms).toISOString();
const day = 24 * 60 * 60_000;

test("a part of a day counts as a day, so the last day never reads zero", () => {
  expect(trialDaysLeft(after(14 * day), now)).toBe(14);
  expect(trialDaysLeft(after(13 * day + 1), now)).toBe(14);
  expect(trialDaysLeft(after(60_000), now)).toBe(1);
});

test("an ended trial has no days left, even when the server's clock is ahead", () => {
  expect(trialDaysLeft(now, now)).toBe(0);
  expect(trialDaysLeft(after(-day), now)).toBe(0);
});
