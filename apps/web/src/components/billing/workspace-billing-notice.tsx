import type { BillingNotice } from "@substrate/contracts/billing";

import type { ReactNode } from "react";

import { trialDaysLeft } from "./trial-days";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-frame";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Clock, TriangleAlert } from "lucide-react";

/** Compact billing status in the window's top bar. Nothing for other states. */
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
  let label: string;
  let detail: string;
  const overdue = notice?.state === "past_due";
  if (notice?.state === "trial" && notice.trialEndsAt) {
    const days = trialDaysLeft(notice.trialEndsAt, notice.serverNow);
    label = `${days} ${days === 1 ? "day" : "days"} left in trial`;
    detail = "The workspace owner can subscribe to keep it open.";
    if (owner)
      detail = notice.billingSetUp
        ? "Add a payment method before it ends to keep using this workspace."
        : "Set up billing to keep using this workspace after the trial. No card is needed until it ends.";
  } else if (overdue) {
    label = "Payment failed";
    detail = owner
      ? "Update the payment method to keep this workspace open."
      : "Ask the workspace owner to update the payment method.";
  } else return null;
  const Icon = overdue ? TriangleAlert : Clock;
  return (
    <DesktopTitleBarContent>
      <div
        data-workspace-billing
        className="flex h-10 shrink-0 items-center justify-center gap-3 bg-rail px-3 text-xs text-muted-foreground"
      >
        <ActionTooltip label={detail}>
          <span
            role={overdue ? "alert" : "status"}
            tabIndex={0}
            className="flex min-w-0 items-center gap-2"
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </span>
        </ActionTooltip>
        {owner && action}
        {error && <span role="alert">{error}</span>}
      </div>
    </DesktopTitleBarContent>
  );
}
