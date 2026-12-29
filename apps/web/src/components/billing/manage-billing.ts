import {
  canManageBilling,
  type BillingNotice,
  type BillingView,
} from "@substrate/contracts/billing";
import { ApiError } from "@substrate/contracts/http-result";

type BillingManagementState = Pick<BillingView, "owner" | "state"> | undefined;

/** What to show when the Stripe page could not be opened: the server's message, when it has one. */
export function paymentErrorMessage(error: Error) {
  return error instanceof ApiError && error.userMessage
    ? error.userMessage
    : "Couldn’t open the payment page. Try again.";
}

export function billingSettingsAction(
  billing: BillingManagementState,
  notice: Pick<BillingNotice, "billingSetUp"> | null | undefined,
) {
  if (!canManageBilling(billing) || !notice) return null;
  return notice.billingSetUp ? "Manage billing" : "Set up billing";
}
