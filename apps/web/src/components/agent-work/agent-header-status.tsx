import type { AgentQuotaView } from "@substrate/contracts/harness-runtime";

import { Link } from "@tanstack/react-router";

import { QuotaUsage } from "./quota/quota-usage";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { quotaWarning } from "@/lib/agent-work/quota";
import type { AgentHeaderStatus as HeaderStatus } from "@/lib/agent-work/status";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { cn } from "cn";
import { CircleAlert, MonitorOff } from "lucide-react";

function AgentHeaderWarning({ text = "Warning" }: { text?: string }) {
  return (
    <span className={cn("flex items-center gap-1.5 text-xs", toneText.warning)}>
      <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
      {text}
    </span>
  );
}

export function AgentHeaderStatus({
  status,
  conversations,
  agentId,
  quota,
}: {
  status: HeaderStatus;
  conversations: readonly Conversation[];
  agentId?: string;
  quota?: AgentQuotaView | null;
}) {
  const { organizationId } = useWorkspaceScope();
  if (status.tone === "attention")
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <AgentHeaderWarning text={status.label} />
        {agentId && !!quota?.pools.length && (
          <QuotaUsage agentId={agentId} warning={quotaWarning(quota)} />
        )}
      </span>
    );
  const place = conversations.find(
    (conversation) => conversation.id === status.elsewhereConversationId,
  );
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {!status.mood && <MonitorOff aria-hidden="true" className="size-3.5 shrink-0" />}
      <span className={cn("shrink-0", toneText[status.tone])}>{status.label}</span>
      {place && (
        <span className="flex min-w-0 gap-1">
          in
          <Link
            {...messageLink(organizationId, place.id)}
            className="truncate font-medium text-foreground hover:underline"
          >
            {conversationTextLabel(place)}
          </Link>
        </span>
      )}
      {agentId && !!quota?.pools.length && (
        <QuotaUsage agentId={agentId} warning={quotaWarning(quota)} />
      )}
    </span>
  );
}
