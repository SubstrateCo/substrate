import type { AgentUncertainItemView } from "@substrate/contracts/agent-work";
import {
  attentionAgent,
  type AttentionEntry,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { attentionReasonText } from "@substrate/contracts/agent-work/presentation/status";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { RequestCard } from "../requests/request-card";
import { InboxReceiptView } from "../turns/turn-work";
import { NeedsAttention } from "./needs-attention";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDiscardItem, useResendItem } from "@/queries/agent-work/mutations";
import { toast } from "sonner";

function UncertainInput({ item }: { item: AgentUncertainItemView }) {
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

export function AttentionEntryBody({ entry }: { entry: AttentionEntry }) {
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
