import type { BillingNotice, BillingView } from "@substrate/contracts/billing";

type BillingManagementState = Pick<BillingView, "owner" | "state"> | undefined;

/**
 * Whether the settings offer the Stripe billing page. Only the owner pays, and a complimentary
 * workspace has nothing to pay; the server refuses both as well.
 */
export function canManageBilling(billing: BillingManagementState) {
  return Boolean(billing?.owner && billing.state !== "complimentary");
}

export function billingSettingsAction(
  billing: BillingManagementState,
  notice: Pick<BillingNotice, "billingSetUp"> | null | undefined,
) {
  if (!canManageBilling(billing) || !notice) return null;
  return notice.billingSetUp ? "Manage billing" : "Set up billing";
}
