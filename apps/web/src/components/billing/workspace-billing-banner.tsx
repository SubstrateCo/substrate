import type { BillingNotice } from "@substrate/contracts/billing";

import { paymentErrorMessage } from "./payment-error";
import { WorkspaceBillingNotice } from "./workspace-billing-notice";
import { Button } from "@/components/ui/button";
import { useBillingPayment } from "@/queries/billing/payment";

/** The workspace's billing notice, with the owner's way to add or update a payment method. */
export function WorkspaceBillingBanner({
  organizationId,
  notice,
  owner,
}: {
  organizationId: string | null | undefined;
  notice: BillingNotice | null | undefined;
  owner: boolean;
}) {
  const payment = useBillingPayment(organizationId ?? "");
  const label = notice?.state === "past_due" ? "Update payment method" : "Add payment method";
  return (
    <WorkspaceBillingNotice
      notice={notice}
      owner={owner}
      action={
        organizationId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={payment.isPending}
            onClick={() => payment.mutate()}
          >
            {label}
          </Button>
        )
      }
      error={payment.error && paymentErrorMessage(payment.error)}
    />
  );
}
