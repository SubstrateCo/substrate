import { createMeetingIceLimit } from "./limit";
import { expect, test } from "bun:test";

test("checks enforce the limit without consuming the last available issuance", () => {
  let now = 0;
  const limit = createMeetingIceLimit(() => now);
  limit("alice");
  limit("bob");
  now = 1;
  for (let index = 0; index < 9; index++) limit("alice");
  expect(() => limit("alice", false)).toThrow("Too many meeting connection attempts");
  now = 10 * 60_000;
  limit("alice", false);
  expect(() => limit("alice")).not.toThrow();
  expect(() => limit("alice", false)).toThrow("Too many meeting connection attempts");
});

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
