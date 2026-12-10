import { operatorCompInput, operatorUncompInput } from "./operator";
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
