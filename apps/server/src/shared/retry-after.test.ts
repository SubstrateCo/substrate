import { expect, test } from "bun:test";
import { parseRetryAfterMs } from "./retry-after";

test("Retry-After distinguishes zero and elapsed delays from missing headers", () => {
  expect(parseRetryAfterMs(null)).toBeNull();
  expect(parseRetryAfterMs("0")).toBe(0);
  expect(parseRetryAfterMs(" 012 ")).toBe(12_000);
  expect(parseRetryAfterMs("Thu, 01 Jan 1970 00:00:01 GMT", 1_500)).toBe(0);
});

test.each([
  "Thu, 01 Jan 1970 00:00:02 GMT",
  "Thursday, 01-Jan-70 00:00:02 GMT",
  "Thu Jan  1 00:00:02 1970",
])("Retry-After measures %s from the supplied clock in UTC", (header) => {
  expect(parseRetryAfterMs(header, 1_250)).toBe(750);
});

test.each([
  "",
  "-1",
  "1.5",
  "1e3",
  "1970-01-01T00:00:02Z",
  "Fri, 31 Feb 2023 00:00:00 GMT",
  "Fri, 01 Jan 1970 00:00:02 GMT",
  "Thu, 01 Jan 1970 24:00:00 GMT",
  "Thu, 01 Jan 1970 00:00:02",
])("Retry-After rejects malformed header %s", (header) => {
  expect(parseRetryAfterMs(header, 0)).toBeNull();
});

test("Retry-After returns null when the delay overflows milliseconds", () => {
  expect(parseRetryAfterMs("9".repeat(400))).toBeNull();
});
