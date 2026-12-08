import { canManageBilling } from "./manage-billing";
import { expect, test } from "bun:test";

test("only the owner of a workspace that pays sees the billing page", () => {
  expect(canManageBilling({ owner: true, state: "active" })).toBe(true);
  expect(canManageBilling({ owner: true, state: "trial" })).toBe(true);
  expect(canManageBilling({ owner: true, state: "past_due" })).toBe(true);
  expect(canManageBilling({ owner: false, state: "active" })).toBe(false);
  expect(canManageBilling({ owner: true, state: "complimentary" })).toBe(false);
  expect(canManageBilling(undefined)).toBe(false);
});
