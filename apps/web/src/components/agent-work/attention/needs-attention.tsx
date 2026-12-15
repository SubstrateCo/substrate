import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { QuotaLimit } from "../quota/quota-limit";
import { TechnicalDetails } from "../work-ui";
import { DecisionActions } from "./decision-actions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { attentionReasonText } from "@/lib/agent-work/status";
import { useAttentionAction, type AttentionAction } from "@/queries/agent-work/mutations";
import { CircleAlert } from "lucide-react";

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

export function NeedsAttention({
  turn,
  agentName,
  uncertainItemIds = [],
}: {
  turn: Pick<AgentWorkTurnView, "id" | "attentionReason"> & {
    userAgentId?: string;
    quotaFailure?: AgentWorkTurnView["quotaFailure"];
    error?: string | null;
  };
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
  const error = turn.error ?? null;
  const quota = turn.quotaFailure;
  return (
    <>
      {quota && turn.userAgentId && <QuotaLimit agentId={turn.userAgentId} failure={quota} />}
      <p className="text-sm wrap-anywhere">
        {quota
          ? `${agentName} stopped because the provider’s usage limit was reached. Your work is kept. Retry when usage is available; a new session will not reset the limit.`
          : attentionReasonText(turn.attentionReason, agentName)}
      </p>
      {error?.trim() && <TechnicalDetails>{error}</TechnicalDetails>}
      <DecisionActions>
        {failure && (
          <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
            <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            {failure}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {(uncertain
            ? uncertainActions
            : stoppedActions.filter((entry) => !quota || entry.action !== "startFresh")
          ).map(({ action, label, variant }) => (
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
