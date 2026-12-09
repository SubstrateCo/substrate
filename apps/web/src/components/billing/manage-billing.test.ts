import { billingSettingsAction, canManageBilling } from "./manage-billing";
import { expect, test } from "bun:test";

test("only the owner of a workspace that pays sees the billing page", () => {
  expect(canManageBilling({ owner: true, state: "active" })).toBe(true);
  expect(canManageBilling({ owner: true, state: "trial" })).toBe(true);
  expect(canManageBilling({ owner: true, state: "past_due" })).toBe(true);
  expect(canManageBilling({ owner: false, state: "active" })).toBe(false);
  expect(canManageBilling({ owner: true, state: "complimentary" })).toBe(false);
  expect(canManageBilling(undefined)).toBe(false);
});

test("billing settings use setup until a subscription exists and never offer payment to members or complimentary owners", () => {
  expect(billingSettingsAction({ owner: true, state: "trial" }, { billingSetUp: false })).toBe(
    "Set up billing",
  );
  for (const state of ["trial", "active", "past_due"] as const)
    expect(billingSettingsAction({ owner: true, state }, { billingSetUp: true })).toBe(
      "Manage billing",
    );
  expect(
    billingSettingsAction({ owner: false, state: "active" }, { billingSetUp: true }),
  ).toBeNull();
  expect(
    billingSettingsAction({ owner: true, state: "complimentary" }, { billingSetUp: true }),
  ).toBeNull();
  expect(billingSettingsAction({ owner: true, state: "trial" }, undefined)).toBeNull();
});
