import { UncertainInput } from "../app/needs-you/uncertain-input";
import { NeedsAttention } from "./needs-attention";
import { RequestCard } from "../requests/request-card";
import { attentionAgent, type AttentionEntry } from "@/lib/agent-work/attention/inbox";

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
