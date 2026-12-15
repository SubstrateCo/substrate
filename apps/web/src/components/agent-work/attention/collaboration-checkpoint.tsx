import {
  collaborationLimits,
  type AgentCollaborationCheckpoint,
  type CollaborationDecision,
} from "@substrate/contracts/agent-work";

import { DecisionActions } from "./decision-actions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCollaborationDecision } from "@/queries/agent-work/mutations";
import { toast } from "sonner";

export function CollaborationCheckpoint({ chain }: { chain: AgentCollaborationCheckpoint }) {
  const { userId, organizationId } = useWorkspaceScope();
  const decision = useCollaborationDecision(userId, organizationId);
  const decide = (action: CollaborationDecision) =>
    decision.mutate(
      { rootId: chain.id, revision: chain.revision, action },
      {
        onError: (error) =>
          toast.error(actionErrorMessage(error, "Couldn’t update this collaboration.")),
      },
    );
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        {chain.reason === "queue_limit" ? "The collaboration reached its message allowance. " : ""}
        Agents used {chain.steps} of {chain.limit} automatic steps. {chain.completed} runs finished;{" "}
        {chain.pending === 1 ? "1 input is waiting." : `${chain.pending} inputs are waiting.`}{" "}
        Continue adds {collaborationLimits.steps} steps and renews the message allowance.{" "}
        {chain.pending === 0 && chain.reason === "step_limit"
          ? "To retry a failed run, choose Continue, then Retry in Needs you. "
          : ""}
        Stop cancels pending work and asks running agents to stop; completed changes remain.
      </p>
      <p className="text-sm text-muted-foreground">
        {chain.reportedTokens === null
          ? "Token usage is incomplete or unavailable. "
          : `Reported usage: at least ${chain.reportedTokens.toLocaleString()} tokens. `}
        This checkpoint enforces execution steps, not an exact spending ceiling.
      </p>
      <DecisionActions>
        <div className="flex flex-wrap gap-2">
          <Button disabled={decision.isPending} onClick={() => decide("continue")}>
            Continue
          </Button>
          <Button variant="outline" disabled={decision.isPending} onClick={() => decide("stop")}>
            Stop
          </Button>
        </div>
      </DecisionActions>
    </div>
  );
}
