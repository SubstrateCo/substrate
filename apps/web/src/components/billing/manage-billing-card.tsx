import { useQuery } from "@tanstack/react-query";

import { billingSettingsAction } from "./manage-billing";
import { paymentErrorMessage } from "./payment-error";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import {
  GroupTitle,
  SettingsCard,
  SettingsNote,
  SettingsRow,
} from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Skeleton } from "@/components/ui/skeleton";
import { billingQueryOptions } from "@/queries/billing/options";
import { useBillingPayment } from "@/queries/billing/payment";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { ArrowUpRight } from "lucide-react";

/**
 * The owner's way to Stripe's billing page at any time, for example to change the card, see
 * invoices or cancel. The settings route is owner-only; complimentary workspaces need no payment.
 */
export function ManageBillingCard({ organizationId }: { organizationId: string }) {
  const billing = useQuery(billingQueryOptions(organizationId));
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const payment = useBillingPayment(organizationId);
  const data = billing.data;
  if (!data)
    return billing.isPending ? (
      <div className="h-48 w-full">
        <Skeleton role="status" aria-label="Loading billing" />
      </div>
    ) : (
      <ErrorState title="Couldn’t load billing" onRetry={() => void billing.refetch()} />
    );
  if (!data.owner) return null;
  const complimentary = data.state === "complimentary";
  const action = billingSettingsAction(data, organization.data?.billing);
  const stateLabels = {
    complimentary: "Complimentary",
    trial: "Free trial",
    active: "Active",
    past_due: "Payment overdue",
    locked: "Locked",
    deletion_due: "Pending deletion",
  };
  return (
    <SettingsCard>
      <GroupTitle
        title={complimentary ? "Complimentary workspace" : "Workspace subscription"}
        description={
          complimentary
            ? "No payment is required for this workspace."
            : "$8 per member per month, plus applicable tax."
        }
        actions={
          action && (
            <PendingButton
              type="button"
              pending={payment.isPending}
              onClick={() => payment.mutate()}
            >
              {action}
              <ArrowUpRight />
            </PendingButton>
          )
        }
      />
      <div className="divide-y">
        <SettingsRow label="Status" control={stateLabels[data.state]} />
        <SettingsRow label="Members" control={data.seats} />
        {data.state === "trial" && data.trialEndsAt && (
          <SettingsRow
            label="Trial ends"
            control={<Timestamp value={data.trialEndsAt} format="date" />}
          />
        )}
        {!complimentary && data.currentPeriodEnd && (
          <SettingsRow
            label={data.cancelAtPeriodEnd ? "Subscription ends" : "Current period ends"}
            control={<Timestamp value={data.currentPeriodEnd} format="date" />}
          />
        )}
        {complimentary && data.complimentaryUntil && (
          <SettingsRow
            label="Complimentary until"
            control={<Timestamp value={data.complimentaryUntil} format="date" />}
          />
        )}
      </div>
      {!complimentary && (
        <SettingsNote icon={<ArrowUpRight />}>
          Billing opens securely on Stripe in your browser. Manage payment methods, invoices, and
          cancellation in the Customer Portal. If billing is not set up, Stripe Checkout starts your
          subscription.
        </SettingsNote>
      )}
      {payment.error && (
        <p role="alert" className="text-sm text-destructive">
          {paymentErrorMessage(payment.error)}
        </p>
      )}
    </SettingsCard>
  );
}
