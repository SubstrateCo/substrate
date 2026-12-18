import {
  collaborationLimits,
  type AgentCollaborationCheckpoint,
  type AgentUncertainItemView,
  type CollaborationDecision,
} from "@substrate/contracts/agent-work";

import { RequestCard } from "../requests/request-card";
import { InboxReceiptView } from "../turns/turn-work";
import { toastError, useUncertainItemActions } from "../work-hooks";
import { DecisionActions } from "./decision-actions";
import { NeedsAttention } from "./needs-attention";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { attentionAgent, type AttentionEntry } from "@/lib/agent-work/attention/inbox";
import { attentionReasonText } from "@/lib/agent-work/status";
import { useCollaborationDecision } from "@/queries/agent-work/mutations";

function CollaborationCheckpoint({ chain }: { chain: AgentCollaborationCheckpoint }) {
  const { userId, organizationId } = useWorkspaceScope();
  const decision = useCollaborationDecision(userId, organizationId);
  const decide = (action: CollaborationDecision) =>
    decision.mutate(
      { rootId: chain.id, revision: chain.revision, action },
      { onError: toastError("Couldn’t update this collaboration.") },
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

function UncertainInput({ item }: { item: AgentUncertainItemView }) {
  const { resolving, uncertain } = useUncertainItemActions(item.id);
  return (
    <InboxReceiptView
      label={attentionReasonText("uncertain_input", item.agent.name)}
      tone="attention"
      sending={false}
      resolving={resolving}
      uncertain={uncertain}
    />
  );
}

export function AttentionEntryBody({ entry }: { entry: AttentionEntry }) {
  if (entry.kind === "collaboration")
    return <CollaborationCheckpoint chain={entry.collaboration} />;
  if (entry.kind === "request") return <RequestCard request={entry.request} inline />;
  if (entry.kind === "turn")
    return (
      <NeedsAttention
        turn={entry.turn}
        agentName={attentionAgent(entry).name}
        uncertainItemIds={entry.uncertainItemIds}
      />
    );
  if (entry.kind === "item") return <UncertainInput item={entry.item} />;
  return (
    <p className="text-sm text-muted-foreground">
      Open the agent’s work to review what stopped and choose how to continue.
    </p>
  );
}
