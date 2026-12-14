import type { BillingNotice } from "@substrate/contracts/billing";

import { useEffect } from "react";

import { takeBillingSetup } from "./billing-setup";
import { paymentErrorMessage } from "./payment-error";
import { useBillingPayment } from "@/queries/billing/payment";
import { toast } from "sonner";

/**
 * Right after the owner creates an organization, opens billing setup once.
 */
export function WorkspaceBillingSetup({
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
    if (organizationId && takeBillingSetup(sessionStorage, organizationId, notice, owner))
      mutate(undefined, { onError: (error) => toast.error(paymentErrorMessage(error)) });
  }, [organizationId, notice, owner, mutate]);
  return null;
}
