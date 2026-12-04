import type { AgentWorkItemView } from "@substrate/contracts/agent-work";

import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAttentionAction } from "@/queries/agent-work/mutations";
import { Trash2 } from "lucide-react";

export function RemoveQueuedWork({
  items,
  onRemoved,
}: {
  items: readonly AgentWorkItemView[];
  onRemoved?: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const remove = useAttentionAction(userId, organizationId);
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="destructive-ghost"
        size="sm"
        disabled={remove.isPending}
        onClick={() => {
          remove.reset();
          setConfirming(true);
        }}
      >
        <Trash2 aria-hidden="true" />
        Remove from queue
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Remove this work from the queue?"
          description={`Removes ${items.length === 1 ? "this input" : `all ${items.length} inputs in this batch`} so the agent will not run it. Source messages and records are kept.`}
          confirmLabel="Remove from queue"
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            remove.mutate(
              { kind: "discard", ids: items.map((item) => item.id) },
              {
                onSuccess: () => {
                  setConfirming(false);
                  onRemoved?.();
                },
              },
            )
          }
        />
      )}
    </>
  );
}
