import type { BillingNotice, BillingView } from "@substrate/contracts/billing";
import { ApiError } from "@substrate/contracts/http-result";

type BillingManagementState = Pick<BillingView, "owner" | "state"> | undefined;

/** What to show when the Stripe page could not be opened: the server's message, when it has one. */
export function paymentErrorMessage(error: Error) {
  return error instanceof ApiError && error.userMessage
    ? error.userMessage
    : "Couldn’t open the payment page. Try again.";
}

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
