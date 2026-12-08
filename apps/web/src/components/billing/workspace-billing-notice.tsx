import type { BillingNotice } from "@substrate/contracts/billing";

import type { ReactNode } from "react";

import { trialDaysLeft } from "./trial-days";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Clock, TriangleAlert } from "lucide-react";

/** The trial's days left, or a failed payment, above the workspace. Nothing for other states. */
export function WorkspaceBillingNotice({
  notice,
  owner,
  action,
  error,
}: {
  notice: BillingNotice | null | undefined;
  owner: boolean;
  /** The owner's way to pay. */
  action?: ReactNode;
  error?: ReactNode;
}) {
  if (notice?.state === "trial" && notice.trialEndsAt) {
    const days = trialDaysLeft(notice.trialEndsAt, notice.serverNow);
    const left = `${days} ${days === 1 ? "day" : "days"} left in the free trial.`;
    let next = "The workspace owner can subscribe to keep it open.";
    if (owner)
      next = notice.billingSetUp
        ? "Add a payment method before it ends to keep using this workspace."
        : "Set up billing to keep using this workspace after the trial. No card is needed until it ends.";
    return (
      <div className="px-3 pt-3">
        <InlineNotice icon={Clock} action={owner && action} error={error}>
          {left} {next}
        </InlineNotice>
      </div>
    );
  }
  if (notice?.state === "past_due")
    return (
      <div className="px-3 pt-3">
        <InlineNotice icon={TriangleAlert} tone="warning" action={owner && action} error={error}>
          {owner
            ? "The last payment failed. Update the payment method to keep this workspace open."
            : "The last payment for this workspace failed. Ask the workspace owner to update the payment method."}
        </InlineNotice>
      </div>
    );
  return null;
}
