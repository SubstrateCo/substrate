import { timeZoneToSave } from "./time-zone";
import { expect, test } from "bun:test";

test("stores the device zone once it differs from the account's, and only after the summary loads", () => {
  expect(timeZoneToSave(undefined, "Europe/Paris", undefined)).toBe(false);
  expect(timeZoneToSave("Europe/Paris", "Europe/Paris", undefined)).toBe(false);
  expect(timeZoneToSave(null, "Europe/Paris", undefined)).toBe(true);
  expect(timeZoneToSave("America/Toronto", "Europe/Paris", undefined)).toBe(true);
  expect(timeZoneToSave("America/Toronto", "Europe/Paris", "Europe/Paris")).toBe(false);
});
