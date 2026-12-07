import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";
import {
  attentionFailures,
  stoppedActions,
  uncertainActions,
} from "@substrate/contracts/agent-work/presentation/actions";
import { attentionReasonText } from "@substrate/contracts/agent-work/presentation/status";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { TechnicalDetails } from "../work-ui";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAttentionAction } from "@/queries/agent-work/mutations";
import { CircleAlert } from "lucide-react";

export function NeedsAttention({
  turn,
  agentName,
  uncertainItemIds = [],
}: {
  turn: Pick<AgentWorkTurnView, "id" | "attentionReason"> & { error?: string | null };
  agentName: string;
  uncertainItemIds?: readonly string[];
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const attempt = useAttentionAction(userId, organizationId);
  const pending = attempt.isPending ? attempt.variables.kind : undefined;
  const failure = attempt.isError
    ? actionErrorMessage(attempt.error, attentionFailures[attempt.variables.kind])
    : undefined;
  const uncertain = turn.attentionReason === "uncertain_input" && uncertainItemIds.length > 0;
  const error = turn.error ?? null;
  return (
    <>
      <p>{attentionReasonText(turn.attentionReason, agentName)}</p>
      {error?.trim() && <TechnicalDetails>{error}</TechnicalDetails>}
      {failure && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
          <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          {failure}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(uncertain ? uncertainActions : stoppedActions).map(({ action, label, variant }) => (
          <PendingButton
            key={action}
            type="button"
            size="sm"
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
    </>
  );
}
