import type { AgentUncertainItemView } from "@substrate/contracts/agent-work";

import { InboxReceiptView } from "../../turns/inbox-receipt-view";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { attentionReasonText } from "@/lib/agent-work/status";
import { useDiscardItem, useResendItem } from "@/queries/agent-work/mutations";
import { toast } from "sonner";

export function UncertainInput({ item }: { item: AgentUncertainItemView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const resend = useResendItem(userId, organizationId);
  const discard = useDiscardItem(userId, organizationId);
  return (
    <InboxReceiptView
      label={attentionReasonText("uncertain_input", item.agent.name)}
      tone="attention"
      sending={false}
      resolving={resend.isPending || discard.isPending}
      uncertain={{
        onResend: () =>
          resend.mutate(item.id, {
            onError: (error) =>
              toast.error(actionErrorMessage(error, "We couldn't resend the message.")),
          }),
        onDiscard: () =>
          discard.mutate(item.id, {
            onError: (error) =>
              toast.error(actionErrorMessage(error, "We couldn't discard the message.")),
          }),
      }}
    />
  );
}
