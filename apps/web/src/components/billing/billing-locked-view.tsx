import type { ReactNode } from "react";

import { AuthFrame } from "@/components/auth/auth-frame";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";

/**
 * The whole window while a workspace is locked for billing. Only the owner can pay, on a
 * Stripe-hosted page; everyone else is told to ask them.
 */
export function BillingLockedView({
  status,
  owner,
  deletionDueAt,
  onRetry,
  onSubscribe,
  subscribing,
  subscribeError,
  deleteWorkspace,
  switchWorkspace,
}: {
  status: "loading" | "error" | "ready";
  owner: boolean;
  deletionDueAt: string | null;
  onRetry: () => void;
  onSubscribe: () => void;
  subscribing: boolean;
  subscribeError: string | null;
  /** The owner's way to delete the workspace instead of paying. Shown only to the owner. */
  deleteWorkspace: ReactNode;
  /** A link to the workspace list. */
  switchWorkspace: ReactNode;
}) {
  return (
    <AuthFrame
      title="This workspace is locked"
      description={
        owner
          ? "The free trial or the subscription has ended. Subscribe to open the workspace again."
          : "The free trial or the subscription has ended. Ask the workspace owner to subscribe to open it again."
      }
      actions={<SignOutButton />}
      footer={switchWorkspace}
    >
      {status === "error" && (
        <ErrorState
          variant="compact"
          title="Couldn’t load the workspace’s billing"
          onRetry={onRetry}
        />
      )}
      {status === "loading" && <SkeletonText width="16rem" />}
      {status === "ready" && deletionDueAt && (
        <p className="text-sm text-muted-foreground">
          Without a subscription, the workspace and its data are eligible for deletion from{" "}
          <Timestamp value={deletionDueAt} format="date" />.
        </p>
      )}
      {owner && (
        <div className="grid min-w-0 grid-cols-1">
          <Button
            type="button"
            size="lg"
            disabled={status !== "ready" || subscribing}
            onClick={onSubscribe}
          >
            Subscribe
          </Button>
        </div>
      )}
      {owner && subscribeError && (
        <p role="alert" className="text-sm text-destructive">
          {subscribeError}
        </p>
      )}
      {owner && status === "ready" && deleteWorkspace}
    </AuthFrame>
  );
}
