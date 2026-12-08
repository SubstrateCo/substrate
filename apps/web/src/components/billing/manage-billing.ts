import type { BillingView } from "@substrate/contracts/billing";

/**
 * Whether the settings offer the Stripe billing page. Only the owner pays, and a complimentary
 * workspace has nothing to pay; the server refuses both as well.
 */
export function canManageBilling(billing: Pick<BillingView, "owner" | "state"> | undefined) {
  return Boolean(billing?.owner && billing.state !== "complimentary");
}
