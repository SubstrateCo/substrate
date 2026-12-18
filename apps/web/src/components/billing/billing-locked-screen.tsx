import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";

import type { ComponentProps } from "react";

import { BillingLockedView } from "./billing-locked-view";
import { paymentErrorMessage } from "./manage-billing";
import { DeleteWorkspace } from "@/components/organizations/delete-workspace";
import { billingQueryOptions } from "@/queries/billing/options";
import { useBillingPayment } from "@/queries/billing/payment";

/** Reads the locked workspace's billing, and returns to the workspace once it is open again. */
export function BillingLockedScreen({ organizationId }: { organizationId: string }) {
  const billing = useQuery(billingQueryOptions(organizationId));
  const payment = useBillingPayment(organizationId);
  const data = billing.data;
  if (data && data.state !== "locked" && data.state !== "deletion_due")
    return <Navigate to="/messages" replace />;
  let status: ComponentProps<typeof BillingLockedView>["status"] = "loading";
  if (data) status = "ready";
  else if (billing.error) status = "error";
  return (
    <BillingLockedView
      status={status}
      owner={data?.owner ?? false}
      deletionDueAt={data?.deletionDueAt ?? null}
      onRetry={() => void billing.refetch()}
      onSubscribe={() => payment.mutate()}
      subscribing={payment.isPending}
      subscribeError={payment.error ? paymentErrorMessage(payment.error) : null}
      deleteWorkspace={data?.owner && <DeleteWorkspace organizationId={organizationId} />}
      switchWorkspace={<Link to="/organizations">Switch workspace</Link>}
    />
  );
}
