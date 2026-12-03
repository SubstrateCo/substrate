import { createMeetingIceLimit } from "./ice-limit";
import { expect, test } from "bun:test";

test("the rolling window retains recent issuances when only the oldest expires", () => {
  let now = 0;
  const limit = createMeetingIceLimit(() => now);
  limit("alice");
  now = 60_000;
  for (let index = 0; index < 9; index++) limit("alice");
  expect(() => limit("alice")).toThrow("Too many meeting connection attempts");
  expect(() => limit("bob")).not.toThrow();
  now = 10 * 60_000;
  expect(() => limit("alice")).not.toThrow();
  expect(() => limit("alice")).toThrow("Too many meeting connection attempts");
  now = 21 * 60_000;
  for (let index = 0; index < 10; index++) limit("alice");
  expect(() => limit("alice")).toThrow("Too many meeting connection attempts");
});
