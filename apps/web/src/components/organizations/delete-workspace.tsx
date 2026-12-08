import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useDeleteOrganization } from "@/queries/organizations/mutations";

/**
 * The owner's "Delete workspace" action and its confirmation. Render it only for the owner; the
 * server refuses everyone else. A successful delete leaves for the workspace list.
 */
export function DeleteWorkspace({ organizationId }: { organizationId: string }) {
  const [confirming, setConfirming] = useState(false);
  const remove = useDeleteOrganization(organizationId);
  return (
    <>
      <Button
        type="button"
        variant="destructive-ghost"
        size="sm"
        onClick={() => setConfirming(true)}
      >
        Delete workspace
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Delete this workspace?"
          description="Every message, file, task and record in it is deleted for every member. This cannot be undone."
          confirmLabel="Delete workspace"
          destructive
          pending={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={() => {
            remove.reset();
            setConfirming(false);
          }}
        />
      )}
    </>
  );
}
