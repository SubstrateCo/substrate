import { canManageBilling, type BillingView } from "@substrate/contracts/billing";
import { ApiError } from "@substrate/contracts/http-result";

/** What to show when the Stripe page could not be opened: the server's message, when it has one. */
export function paymentErrorMessage(error: Error) {
  return error instanceof ApiError && error.userMessage
    ? error.userMessage
    : "Couldn’t open the payment page. Try again.";
}

export function billingSettingsAction(
  billing: Pick<BillingView, "owner" | "state" | "billingSetUp">,
) {
  if (!canManageBilling(billing)) return null;
  return billing.billingSetUp ? "Manage billing" : "Set up billing";
}
