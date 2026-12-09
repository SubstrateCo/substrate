import type { BillingNotice } from "@substrate/contracts/billing";

import { useEffect } from "react";

import { billingActionLabel, takeBillingSetup } from "./billing-setup";
import { paymentErrorMessage } from "./payment-error";
import { WorkspaceBillingNotice } from "./workspace-billing-notice";
import { Button } from "@/components/ui/button";
import { useBillingPayment } from "@/queries/billing/payment";

/**
 * The workspace's billing notice, with the owner's way to set up billing or add or update a
 * payment method. Right after the owner created the organization, it opens billing setup once.
 */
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
  const { mutate } = payment;
  useEffect(() => {
    if (organizationId && takeBillingSetup(sessionStorage, organizationId, notice, owner)) mutate();
  }, [organizationId, notice, owner, mutate]);
  return (
    <WorkspaceBillingNotice
      notice={notice}
      owner={owner}
      action={
        organizationId &&
        notice && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={payment.isPending}
            onClick={() => payment.mutate()}
          >
            {billingActionLabel(notice)}
          </Button>
        )
      }
      error={payment.error && paymentErrorMessage(payment.error)}
    />
  );
}
