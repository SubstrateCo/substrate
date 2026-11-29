import type { AgentWorkSessionView } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { hiddenConversation } from "@/lib/agent-work/hidden-records";
import { workSubject } from "@/lib/agent-work/work-console";
import { messageLink } from "@/lib/navigation/record-links";
import { ArrowUpRight } from "lucide-react";

export function WorkSources({
  organizationId,
  session,
  sources,
  previews,
}: {
  organizationId: string;
  session?: AgentWorkSessionView;
  sources: { messageId: string; conversationId: string }[];
  previews: Record<string, string>;
}) {
  if (session?.placeVisible === false)
    return <p className="text-sm text-muted-foreground">{hiddenConversation}</p>;
  if (sources.length)
    return sources.map((source, index) => {
      const label = sources.length > 1 ? `Source message ${index + 1}` : "Open source message";
      return (
        <Link
          key={source.messageId}
          {...messageLink(organizationId, source.conversationId, source.messageId)}
          aria-label={label}
          className="grid w-fit gap-1 text-sm text-primary hover:underline"
        >
          <span className="flex items-center gap-2">
            {label}
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </span>
          {previews[source.messageId] && (
            <span className="text-sm text-foreground">
              {workSubject(previews[source.messageId])}
            </span>
          )}
        </Link>
      );
    });
  const place = session?.origin ?? session?.destination;
  if (place)
    return (
      <Link
        {...messageLink(organizationId, place.conversationId, place.threadId ?? undefined)}
        className="text-sm text-primary hover:underline"
      >
        Open conversation
      </Link>
    );
  let label = "No accessible source message";
  if (session?.kind === "helper") label = "Delegated by this agent";
  if (session?.kind === "routine") label = "Scheduled routine";
  return <p className="text-sm text-muted-foreground">{label}</p>;
}
