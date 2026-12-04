import type { AgentWorkItemView } from "@substrate/contracts/agent-work";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCancelWake } from "@/queries/agent-work/mutations";
import { toast } from "sonner";

/** A wake the agent set for itself, which the owner can cancel before it runs. */
export function ScheduledWake({ item }: { item: AgentWorkItemView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const cancel = useCancelWake(userId, organizationId);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">
        Wakes at <Timestamp value={item.availableAt} format="datetime" />
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={cancel.isPending}
        onClick={() =>
          cancel.mutate(item.id, {
            onError: (error) =>
              toast.error(actionErrorMessage(error, "We couldn’t cancel the wake. Try again.")),
          })
        }
      >
        {cancel.isPending ? "Cancelling…" : "Cancel wake"}
      </Button>
    </div>
  );
}
