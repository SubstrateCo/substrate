import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { TechnicalDetails } from "../work-ui";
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
  turn: Pick<AgentWorkTurnView, "id" | "attentionReason"> & { error?: string | null };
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
  return (
    <>
      <p className="text-sm wrap-anywhere">
        {attentionReasonText(turn.attentionReason, agentName)}
      </p>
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
            // oxlint-disable-next-line shadcn/no-restyle -- Recovery decisions need full touch targets, with compact desktop controls.
            className="[@media(pointer:coarse)]:min-h-11"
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
