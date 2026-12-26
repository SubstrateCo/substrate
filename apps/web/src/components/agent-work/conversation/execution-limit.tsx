import type { AgentExecutionLimit } from "@substrate/contracts/agent-work";

import { DecisionActions } from "../attention/decision-actions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useItemCommand } from "@/queries/agent-work/mutations";
import { TriangleAlert } from "lucide-react";

const units = { starts: "attempt", tools: "tool call", minutes: "minute" };

export function ExecutionLimit({
  warning,
  compact = false,
  canContinue = true,
}: {
  warning: Pick<AgentExecutionLimit, "name" | "owner">;
  compact?: boolean;
  canContinue?: boolean;
}) {
  const { name, owner } = warning;
  const { userId, organizationId } = useWorkspaceScope();
  const resume = useItemCommand(userId, organizationId, "continue");
  const dismiss = useItemCommand(userId, organizationId, "discard");
  const error = resume.error ?? dismiss.error;
  return (
    <div className={compact ? "min-w-0" : "min-w-0 px-4 py-1 sm:pl-16"}>
      <InlineNotice
        tone="warning"
        icon={TriangleAlert}
        error={error && actionErrorMessage(error, "Couldn’t update this request. Try again.")}
        action={
          owner && (
            <DecisionActions>
              <div className="flex flex-wrap gap-2">
                <PendingButton
                  size="sm"
                  pending={resume.isPending}
                  disabled={dismiss.isPending || !canContinue}
                  onClick={() => resume.mutate(owner.itemId)}
                >
                  Continue working
                </PendingButton>
                <PendingButton
                  size="sm"
                  variant="ghost"
                  pending={dismiss.isPending}
                  disabled={resume.isPending}
                  onClick={() => dismiss.mutate(owner.itemId)}
                >
                  Dismiss
                </PendingButton>
              </div>
            </DecisionActions>
          )
        }
      >
        <span className="block font-medium wrap-anywhere">{name} paused this request</span>
        <span className="block text-muted-foreground">
          {owner
            ? `This request reached its safety limit of ${owner.limit} ${units[owner.reason]}${owner.limit === 1 ? "" : "s"}. Continuing resets the limits for this request only.`
            : "The agent’s owner can continue this request."}
        </span>
      </InlineNotice>
    </div>
  );
}
