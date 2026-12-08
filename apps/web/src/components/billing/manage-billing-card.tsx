import { useQuery } from "@tanstack/react-query";

import { canManageBilling } from "./manage-billing";
import { paymentErrorMessage } from "./payment-error";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { GroupTitle, SettingsCard } from "@/components/layout/settings-section";
import { billingQueryOptions } from "@/queries/billing/options";
import { useBillingPayment } from "@/queries/billing/payment";

/**
 * The owner's way to Stripe's billing page at any time, for example to change the card, see
 * invoices or cancel. Other members see nothing here; the workspace banners tell them whom to ask.
 */
export function ManageBillingCard({ organizationId }: { organizationId: string }) {
  const billing = useQuery(billingQueryOptions(organizationId));
  const payment = useBillingPayment(organizationId);
  if (!canManageBilling(billing.data)) return null;
  return (
    <SettingsCard>
      <GroupTitle
        title="Billing"
        description="Change the payment method, see invoices, or cancel the subscription on Stripe's billing page."
        actions={
          <PendingButton
            type="button"
            variant="outline"
            pending={payment.isPending}
            onClick={() => payment.mutate()}
          >
            Manage billing
          </PendingButton>
        }
      />
      {payment.error && (
        <p role="alert" className="text-sm text-destructive">
          {paymentErrorMessage(payment.error)}
        </p>
      )}
    </SettingsCard>
  );
}
