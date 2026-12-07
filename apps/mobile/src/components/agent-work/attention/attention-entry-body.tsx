import type { AgentUncertainItemView } from "@substrate/contracts/agent-work";
import {
  attentionAgent,
  type AttentionEntry,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { attentionReasonText } from "@substrate/contracts/agent-work/presentation/status";

import { useAgentWorkEnv } from "../env";
import { RequestCard } from "../requests/request-card";
import { InboxReceiptView } from "../turns/inbox-receipt";
import { NeedsAttention } from "./needs-attention";
import { Text } from "@/components/ui/text";
import { useDiscardItem, useResendItem } from "@/features/agent-work/mutations";
import { errorText } from "@/features/records/format";
import { captureToast } from "@/lib/toast";

function UncertainInput({ item }: { item: AgentUncertainItemView }) {
  const { scope } = useAgentWorkEnv();
  const resend = useResendItem(scope);
  const discard = useDiscardItem(scope);
  return (
    <InboxReceiptView
      label={attentionReasonText("uncertain_input", item.agent.name)}
      tone="attention"
      sending={false}
      resolving={resend.isPending || discard.isPending}
      uncertain={{
        onResend: () => {
          const feedback = captureToast();
          resend.mutate(item.id, {
            onError: (error) => feedback.error(errorText(error, "We couldn't resend the message.")),
          });
        },
        onDiscard: () => {
          const feedback = captureToast();
          discard.mutate(item.id, {
            onError: (error) =>
              feedback.error(errorText(error, "We couldn't discard the message.")),
          });
        },
      }}
    />
  );
}

/** What the owner does about one Needs you entry. */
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
    <Text className="text-sm text-muted-foreground">
      Open the agent’s work to review what stopped and choose how to continue.
    </Text>
  );
}
