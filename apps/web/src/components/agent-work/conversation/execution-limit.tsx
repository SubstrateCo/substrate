import type { AgentExecutionLimit } from "@substrate/contracts/agent-work";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useContinueItem, useDiscardItem } from "@/queries/agent-work/mutations";
import { TriangleAlert } from "lucide-react";

const units = { starts: "starts", tools: "tool calls", minutes: "minutes" };

export function ExecutionLimit({ warning }: { warning: AgentExecutionLimit }) {
  const { name, owner } = warning;
  const { userId, organizationId } = useWorkspaceScope();
  const resume = useContinueItem(userId, organizationId);
  const dismiss = useDiscardItem(userId, organizationId);
  const error = resume.error ?? dismiss.error;
  return (
    <div className="min-w-0 px-4 py-1 sm:pl-16">
      <InlineNotice
        tone="warning"
        icon={TriangleAlert}
        error={error && actionErrorMessage(error, "Couldn’t update this request. Try again.")}
        action={
          owner && (
            <div className="flex flex-wrap gap-2">
              <PendingButton
                size="sm"
                pending={resume.isPending}
                disabled={dismiss.isPending}
                onClick={() => resume.mutate(owner.itemId)}
              >
                Continue anyway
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
          )
        }
      >
        <span className="block font-medium wrap-anywhere">{name} reached an execution limit</span>
        <span className="block text-muted-foreground">
          {owner
            ? `This task reached its limit of ${owner.limit} ${units[owner.reason]}. Continue with a fresh budget for this request only.`
            : "The agent’s owner can continue this request."}
        </span>
      </InlineNotice>
    </div>
  );
}
