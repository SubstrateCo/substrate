import type { ConversationCallSummary } from "@substrate/contracts/meetings";

import { useQuery } from "@tanstack/react-query";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PersonAvatar } from "@/components/people/person-avatar";
import { AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { callSummariesOptions } from "@/queries/meetings/summaries";
import { useRealtimeLive } from "@/queries/realtime/health";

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
  const participants = summary.participants.slice(0, 3);
  const others = summary.participantCount - participants.length;
  const names = participants.map((person) => person.name).join(", ");
  const label = `Call running · ${names}${others > 0 ? ` and ${others} ${others === 1 ? "other" : "others"}` : ""}`;
  return (
    <ActionTooltip label={label}>
      <span className="shrink-0 md:mr-6">
        <AvatarGroup role="img" aria-label={label}>
          {participants.map((person) => (
            <PersonAvatar key={person.actorId} name={person.name} image={person.image} size="xs" />
          ))}
          {others > 0 && <AvatarGroupCount>+{others}</AvatarGroupCount>}
        </AvatarGroup>
      </span>
    </ActionTooltip>
  );
}
