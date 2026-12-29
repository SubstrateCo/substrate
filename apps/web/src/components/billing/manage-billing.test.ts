import { billingSettingsAction } from "./manage-billing";
import { expect, test } from "bun:test";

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
