import {
  operatorCompInput,
  operatorUncompInput,
  operatorDestructiveInput,
  operatorDirectoryInput,
} from "./operator";
import { expect, test } from "bun:test";

test("billing changes require an expected identity and an explicit grant expiry", () => {
  const note = "Approved";
  expect(operatorCompInput.safeParse({ note, until: null }).success).toBe(false);
  expect(operatorUncompInput.safeParse({ note }).success).toBe(false);
  const input = { expectedUserId: "operator", note };
  expect(operatorCompInput.safeParse(input).success).toBe(false);
  expect(operatorCompInput.safeParse({ ...input, until: null }).success).toBe(true);
});

test.each(["operatorUserId", "userId"])(
  "billing mutations reject a caller-supplied actor field: %s",
  (field) => {
    const input = { expectedUserId: "operator", note: "Approved", [field]: "forged" };
    expect(operatorCompInput.safeParse({ ...input, until: null }).success).toBe(false);
    expect(operatorUncompInput.safeParse(input).success).toBe(false);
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

test("destructive confirmations require the operator identity, reason and target confirmation", () => {
  const valid = operatorDestructiveInput.parse({
    expectedUserId: "operator",
    confirmation: "acme",
    reason: "Test workspace",
  });
  for (const input of [
    { ...valid, reason: " " },
    { ...valid, reason: "x".repeat(1001) },
    { ...valid, confirmation: "" },
    { ...valid, expectedUserId: "" },
    { ...valid, operatorUserId: "forged" },
  ])
    expect(operatorDestructiveInput.safeParse(input).success).toBe(false);
});
