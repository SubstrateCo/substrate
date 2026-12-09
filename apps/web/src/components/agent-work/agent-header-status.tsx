import { Link } from "@tanstack/react-router";

import { toneText } from "@/components/feedback/badges/tag-styles";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { AgentHeaderStatus as HeaderStatus } from "@/lib/agent-work/status";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { cn } from "cn";
import { CircleAlert, MonitorOff } from "lucide-react";

export function AgentHeaderStatus({
  status,
  conversations,
}: {
  status: HeaderStatus;
  conversations: readonly Conversation[];
}) {
  const { organizationId } = useWorkspaceScope();
  const place = conversations.find(
    (conversation) => conversation.id === status.elsewhereConversationId,
  );
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {!status.mood &&
        (status.tone === "attention" ? (
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
        ) : (
          <MonitorOff aria-hidden="true" className="size-3.5 shrink-0" />
        ))}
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
    </span>
  );
}
