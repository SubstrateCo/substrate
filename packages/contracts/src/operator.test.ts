import {
  operatorCompInput,
  operatorUncompInput,
  operatorDestructiveInput,
  operatorDirectoryInput,
  operatorUsersInput,
} from "./operator";
import { expect, test } from "bun:test";

test("operator mutations require a bounded reason and valid explicit expiry", () => {
  const identity = { expectedUserId: "operator" };
  expect(
    operatorCompInput.safeParse({ ...identity, until: null, note: "Approved sponsor" }).success,
  ).toBe(true);
  expect(
    operatorCompInput.safeParse({ ...identity, until: "invalid", note: "Approved" }).success,
  ).toBe(false);
  expect(operatorCompInput.safeParse({ ...identity, until: null, note: " " }).success).toBe(false);
  expect(
    operatorCompInput.safeParse({ ...identity, until: null, note: "x".repeat(501) }).success,
  ).toBe(false);
  expect(
    operatorUncompInput.safeParse({ ...identity, note: "Grant ended", userId: "forged" }).success,
  ).toBe(false);
});

test.each([undefined, null, "", " ", 123, "x".repeat(201)])(
  "both mutations reject a missing or malformed expected identity: %j",
  (expectedUserId) => {
    expect(
      operatorCompInput.safeParse({ expectedUserId, until: null, note: "Sponsor" }).success,
    ).toBe(false);
    expect(operatorUncompInput.safeParse({ expectedUserId, note: "Grant ended" }).success).toBe(
      false,
    );
  },
);

test("directories allow no search and reject malformed pagination", () => {
  expect(operatorDirectoryInput.parse({})).toEqual({ query: "", offset: 0 });
  expect(operatorDirectoryInput.parse({ query: " Acme ", offset: "25" })).toEqual({
    query: "Acme",
    offset: 25,
  });
  for (const offset of ["-1", "1.5", "abc", "10000000"])
    expect(operatorDirectoryInput.safeParse({ offset }).success).toBe(false);
});

test("user status filters default to all and reject unknown values", () => {
  expect(operatorUsersInput.parse({})).toEqual({ query: "", offset: 0, status: "all" });
  expect(operatorUsersInput.parse({ query: "bob", offset: "25", status: "banned" })).toEqual({
    query: "bob",
    offset: 25,
    status: "banned",
  });
  expect(operatorUsersInput.parse({ status: "active" }).status).toBe("active");
  expect(operatorUsersInput.safeParse({ status: "deleted" }).success).toBe(false);
});

test("destructive confirmations require the operator identity, reason and target confirmation", () => {
  const valid = { expectedUserId: "operator", confirmation: "acme", reason: "Test workspace" };
  expect(operatorDestructiveInput.parse(valid)).toEqual(valid);
  for (const input of [
    { ...valid, reason: " " },
    { ...valid, reason: "x".repeat(1001) },
    { ...valid, confirmation: "" },
    { ...valid, expectedUserId: "" },
    { ...valid, operatorUserId: "forged" },
  ])
    expect(operatorDestructiveInput.safeParse(input).success).toBe(false);
});
