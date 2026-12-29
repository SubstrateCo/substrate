import { memoryCapacityDetails, type AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { QuotaLimit } from "../quota/quota-usage";
import { ActionError, TechnicalDetails } from "../work-ui";
import { DecisionActions } from "./decision-actions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { attentionReasonText } from "@/lib/agent-work/status";
import { agentLink } from "@/lib/navigation/record-links";
import { useAttentionAction, type AttentionAction } from "@/queries/agent-work/mutations";

const failures: Record<AttentionAction, string> = {
  retry: "We couldn’t retry. Try again.",
  dismiss: "We couldn’t dismiss this. Try again.",
  startFresh: "We couldn’t start a fresh session. Try again.",
  resend: "We couldn’t resend the message. Try again.",
  discard: "We couldn’t discard the message. Try again.",
};

type ActionButton = {
  action: AttentionAction;
  label: string;
  variant: "default" | "outline" | "ghost";
};

const uncertainActions: ActionButton[] = [
  { action: "resend", label: "Resend", variant: "default" },
  { action: "discard", label: "Discard", variant: "outline" },
];

const stoppedActions: ActionButton[] = [
  { action: "retry", label: "Retry", variant: "default" },
  { action: "startFresh", label: "Start fresh", variant: "outline" },
  { action: "dismiss", label: "Dismiss", variant: "ghost" },
];

type AttentionTurn = Pick<AgentWorkTurnView, "id" | "attentionReason"> & {
  userAgentId?: string;
  quotaFailure?: AgentWorkTurnView["quotaFailure"];
  error?: string | null;
};

function attentionDetails(turn: AttentionTurn, agentName: string) {
  if (turn.attentionReason === "memory_capacity") {
    const capacity = memoryCapacityDetails(turn.error ?? "Memory is full.");
    return {
      capacity,
      description: `${agentName}’s memory review paused. ${capacity.message} Free space on the home desktop to resume automatically, or retry.`,
      actions: stoppedActions.filter(({ action }) => action === "retry"),
    };
  }
  if (turn.quotaFailure)
    return {
      description: `${agentName} stopped because the provider’s usage limit was reached. Your work is kept. Retry when usage is available; a new session will not reset the limit.`,
      actions: stoppedActions.filter(({ action }) => action !== "startFresh"),
    };
  return {
    description: attentionReasonText(turn.attentionReason, agentName, turn.error ?? null),
    actions: stoppedActions,
  };
}

export function NeedsAttention({
  turn,
  agentName,
  uncertainItemIds = [],
}: {
  turn: AttentionTurn;
  agentName: string;
  uncertainItemIds?: readonly string[];
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const attempt = useAttentionAction(userId, organizationId);
  const pending = attempt.isPending ? attempt.variables.kind : undefined;
  const failure = attempt.isError
    ? actionErrorMessage(attempt.error, failures[attempt.variables.kind])
    : undefined;
  const uncertain = turn.attentionReason === "uncertain_input" && uncertainItemIds.length > 0;
  const { error, quotaFailure: quota } = turn;
  const { capacity, description, actions } = attentionDetails(turn, agentName);
  const buttons = uncertain ? uncertainActions : actions;
  return (
    <>
      {quota && turn.userAgentId && <QuotaLimit agentId={turn.userAgentId} failure={quota} />}
      <p className="text-sm wrap-anywhere">{description}</p>
      {!capacity && error?.trim() && error.trim() !== description && (
        <TechnicalDetails>{error}</TechnicalDetails>
      )}
      {capacity && turn.userAgentId && (
        <div className="flex flex-wrap gap-3 text-sm text-primary">
          {capacity.scopes.map(({ kind, id }) => (
            <Link
              key={`${kind}:${id}`}
              {...agentLink(
                organizationId,
                turn.userAgentId,
                kind === "routine"
                  ? { view: "routines", routineId: id }
                  : { view: "subscriptions", subscriptionId: id },
              )}
              className="hover:underline"
            >
              Manage {kind} {id.slice(0, 8)}
            </Link>
          ))}
          <Link
            {...agentLink(organizationId, turn.userAgentId, { view: "work" })}
            className="hover:underline"
          >
            Manage notes
          </Link>
          <Link
            {...agentLink(organizationId, turn.userAgentId, { view: "profile" })}
            className="hover:underline"
          >
            Manage profile
          </Link>
        </div>
      )}
      <DecisionActions>
        <ActionError message={failure} />
        <div className="flex flex-wrap gap-2">
          {buttons.map(({ action, label, variant }) => (
            <PendingButton
              key={action}
              type="button"
              size="sm"
              touchTarget="coarse"
              variant={variant}
              disabled={!!pending}
              pending={pending === action}
              onClick={() =>
                attempt.mutate({ kind: action, ids: uncertain ? uncertainItemIds : [turn.id] })
              }
            >
              {label}
            </PendingButton>
          ))}
        </div>
      </DecisionActions>
    </>
  );
}
