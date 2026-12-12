import type { ConversationCallSummary } from "@substrate/contracts/meetings";

import { useQuery } from "@tanstack/react-query";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { callSummariesOptions } from "@/queries/meetings/summaries";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Video } from "lucide-react";

const CallsContext = createContext<ReadonlyMap<string, ConversationCallSummary>>(new Map([]));

/** Share one read across all sidebar rows, including collapsed sections and drag previews. */
export function SidebarCalls({ children }: { children: ReactNode }) {
  const { organizationId } = useWorkspaceScope();
  const live = useRealtimeLive(organizationId);
  const query = useQuery(callSummariesOptions(organizationId, live));
  const data = isAccessFailure(query.error) ? undefined : query.data;
  const calls = useMemo(
    () => new Map(data?.map((summary) => [summary.conversationId, summary])),
    [data],
  );
  return <CallsContext value={calls}>{children}</CallsContext>;
}

export function SidebarCallPreview({ conversationId }: { conversationId: string }) {
  const summary = useContext(CallsContext).get(conversationId);
  if (!summary) return null;
  return <ConversationCallPreview summary={summary} />;
}

export function ConversationCallPreview({ summary }: { summary: ConversationCallSummary }) {
  const others = summary.participantCount - summary.participants.length;
  const names = summary.participants.map((person) => person.name).join(", ");
  const label = `Call running · ${names}${others > 0 ? ` and ${others} ${others === 1 ? "other" : "others"}` : ""}`;
  return (
    <ActionTooltip label={label}>
      <span
        role="img"
        aria-label={label}
        className="inline-flex shrink-0 items-center gap-1 md:mr-6"
      >
        <Video aria-hidden="true" className="size-3.5 text-success" />
        <ActorAvatarStack
          actors={summary.participants.map((person) => ({
            key: person.actorId,
            actor: actorIdentity(person),
          }))}
          limit={3}
          total={summary.participantCount}
          surface="rail"
        />
      </span>
    </ActionTooltip>
  );
}
