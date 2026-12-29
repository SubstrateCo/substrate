import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";

import { useEffect } from "react";

import { paymentErrorMessage } from "./manage-billing";
import { AuthFrame } from "@/components/auth/auth-frame";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { DeleteWorkspace } from "@/components/organizations/delete-workspace";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { billingQueryOptions, useBillingPayment } from "@/queries/billing";

/**
 * The whole window while a workspace is locked for billing. Reads the workspace's billing, returns
 * to the workspace once it is open again, and lets the owner pay on Stripe or delete the workspace.
 */
export function BillingLockedScreen({ organizationId }: { organizationId: string }) {
  const billing = useQuery({
    ...billingQueryOptions(organizationId),
    refetchOnMount: "always",
  });
  const { refetch } = billing;
  const payment = useBillingPayment(organizationId);
  useEffect(() => {
    // Returning from the system browser can focus a still-visible desktop window.
    const refresh = () => void refetch();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refetch]);
  const lockedBilling =
    billing.data?.state === "locked" || billing.data?.state === "deletion_due"
      ? billing.data
      : undefined;
  if (!lockedBilling && billing.isFetchedAfterMount && billing.isSuccess)
    return <Navigate to="/messages" replace />;
  return (
    <AuthFrame
      title="This workspace is locked"
      description={
        lockedBilling?.owner
          ? "The free trial or the subscription has ended. Subscribe to open the workspace again."
          : "The free trial or the subscription has ended. Ask the workspace owner to subscribe to open it again."
      }
      actions={<SignOutButton />}
      footer={<Link to="/organizations">Switch workspace</Link>}
    >
      {billing.isError && (
        <ErrorState
          variant="compact"
          title="Couldn’t load the workspace’s billing"
          onRetry={() => void refetch()}
        />
      )}
      {!lockedBilling && !billing.isError && <SkeletonText width="16rem" />}
      {lockedBilling?.deletionDueAt && (
        <p className="text-sm text-muted-foreground">
          Without a subscription, the workspace and its data are eligible for deletion from{" "}
          <Timestamp value={lockedBilling.deletionDueAt} format="date" />.
        </p>
      )}
      {lockedBilling?.owner && (
        <>
          <div className="grid min-w-0 grid-cols-1">
            <Button
              type="button"
              size="lg"
              disabled={payment.isPending}
              onClick={() => payment.mutate()}
            >
              Subscribe
            </Button>
          </div>
          {payment.error && (
            <p role="alert" className="text-sm text-destructive">
              {paymentErrorMessage(payment.error)}
            </p>
          )}
          <DeleteWorkspace organizationId={organizationId} />
        </>
      )}
    </AuthFrame>
  );
}
