import type { DeclineTarget } from "@substrate/contracts/organizations/invitations";

import { useState } from "react";

import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { useDeclineInvitation } from "@/features/organizations/use-workspace-selection";

/** Asks before declining an invitation, as the web `useDeclineInvitationConfirm`. */
export function useDeclineInvitationConfirm({ onDeclined }: { onDeclined?: () => void } = {}) {
  const decline = useDeclineInvitation();
  const [target, setTarget] = useState<DeclineTarget | null>(null);
  const close = () => {
    setTarget(null);
    decline.reset();
  };
  const dialog = target ? (
    <ConfirmDialog
      destructive
      title={`Decline invitation to ${target.organizationName || "this workspace"}?`}
      description="You won’t join this workspace. To join later, ask the owner for a new invitation."
      confirmLabel="Decline invitation"
      pending={decline.isPending}
      error={decline.error}
      errorDescription="We couldn’t decline this invitation. Please try again."
      onConfirm={() =>
        decline.mutate(target.id, {
          onSuccess: () => {
            setTarget(null);
            onDeclined?.();
          },
        })
      }
      onClose={close}
    />
  ) : null;
  return { request: setTarget, dialog, pendingId: decline.isPending ? target?.id : undefined };
}
