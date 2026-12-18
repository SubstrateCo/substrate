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
  const query = useQuery(callSummariesOptions(organizationId, useRealtimeLive(organizationId)));
  const data = isAccessFailure(query.error) ? undefined : query.data;
  const calls = useMemo(() => new Map(data?.map((s) => [s.conversationId, s])), [data]);
  return <CallsContext value={calls}>{children}</CallsContext>;
}

export function SidebarCallPreview({ conversationId }: { conversationId: string }) {
  const summary = useContext(CallsContext).get(conversationId);
  return summary ? <ConversationCallPreview summary={summary} /> : null;
}

export function ConversationCallPreview({ summary }: { summary: ConversationCallSummary }) {
  const people = summary.participants.slice(0, 3);
  const others = summary.participantCount - people.length;
  const extra = others > 0 ? ` and ${others} ${others === 1 ? "other" : "others"}` : "";
  const label = `Call running · ${people.map((p) => p.name).join(", ")}${extra}`;
  return (
    <ActionTooltip label={label}>
      <span className="shrink-0 md:mr-6">
        <AvatarGroup role="img" aria-label={label}>
          {people.map((p) => (
            <PersonAvatar key={p.actorId} name={p.name} image={p.image} size="xs" />
          ))}
          {others > 0 && <AvatarGroupCount>+{others}</AvatarGroupCount>}
        </AvatarGroup>
      </span>
    </ActionTooltip>
  );
}
