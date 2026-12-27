import { billingNoteMaxLength } from "./billing/billing";
import {
  operatorCompInput,
  operatorUncompInput,
  operatorDestructiveInput,
  operatorDirectoryInput,
  operatorUsersInput,
} from "./operator";
import { expect, test } from "bun:test";

test("operator mutations trim reasons and accept explicit valid expiry", () => {
  const identity = { expectedUserId: "operator" };
  expect(
    operatorCompInput.parse({ ...identity, until: null, note: "  Approved sponsor  " }),
  ).toEqual({ ...identity, until: null, note: "Approved sponsor" });
  expect(
    operatorCompInput.parse({
      ...identity,
      until: "2099-01-01T12:00:00+01:00",
      note: "Approved",
    }).until,
  ).toBe("2099-01-01T12:00:00+01:00");
  expect(operatorUncompInput.parse({ ...identity, note: "  Grant ended  " })).toEqual({
    ...identity,
    note: "Grant ended",
  });
  expect(
    operatorCompInput.safeParse({
      ...identity,
      until: null,
      note: "x".repeat(billingNoteMaxLength),
    }).success,
  ).toBe(true);
});

test.each([undefined, "not-a-date", "2099-02-30T12:00:00Z", "2099-01-01"])(
  "complimentary grants reject a missing or malformed expiry: %j",
  (until) => {
    const input = { expectedUserId: "operator", until, note: "Approved" };
    expect(operatorCompInput.safeParse(input).success).toBe(false);
  },
);

test.each([undefined, "", " \n\t ", "x".repeat(billingNoteMaxLength + 1)])(
  "both billing mutations reject an invalid reason: %j",
  (note) => {
    const input = { expectedUserId: "operator", note };
    expect(operatorCompInput.safeParse({ ...input, until: null }).success).toBe(false);
    expect(operatorUncompInput.safeParse(input).success).toBe(false);
  },
);

test.each(["operatorUserId", "userId"])(
  "billing mutations reject a caller-supplied actor field: %s",
  (field) => {
    const input = { expectedUserId: "operator", note: "Approved", [field]: "forged" };
    expect(operatorCompInput.safeParse({ ...input, until: null }).success).toBe(false);
    expect(operatorUncompInput.safeParse(input).success).toBe(false);
  },
);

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
