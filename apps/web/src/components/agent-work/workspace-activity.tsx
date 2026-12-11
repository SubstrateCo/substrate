import type { AgentStatusView } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { HeaderActivity, type HeaderAgentActivity } from "./conversation/header-activity";
import { ActivityTurnTranscript } from "./transcript/turn-transcript";
import { TurnStatus } from "./turns/turn-work";
import { isAccessFailure } from "@/api/access-failure";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-frame";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { Button } from "@/components/ui/button";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { turnWorkLink } from "@/lib/agent-work/links";
import { agentStatus } from "@/lib/agent-work/status";
import { agentActivityOptions, agentStatusOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";

function ActiveAgentStatus({
  userId,
  organizationId,
  status,
  onTranscript,
}: {
  userId: string;
  organizationId: string;
  status: AgentStatusView;
  onTranscript: (turnId: string) => void;
}) {
  // This component mounts inside the open popover, not for each agent in the app header.
  const activity = useInfiniteQuery(
    agentActivityOptions(userId, organizationId, status.userAgentId),
  );
  const turns = activity.data?.pages[0]?.currentTurns.filter((turn) => isWorkingTurn(turn)) ?? [];
  if (activity.error)
    return (
      <Button variant="link" size="xs" onClick={() => void activity.refetch()}>
        Try again
      </Button>
    );
  if (!turns.length)
    return <span className="text-xs text-muted-foreground">{agentStatus(status).label}</span>;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {turns.map((turn) => {
        const session = activity.data?.pages[0]?.sessions.find(
          (entry) => entry.id === turn.sessionId,
        );
        const link = turnWorkLink(organizationId, turn, session);
        return (
          <div key={turn.id} className="flex min-w-0 flex-col items-start gap-1">
            <TurnStatus turn={turn} onTranscript={onTranscript} />
            {link && (
              <Button variant="link" size="xs" asChild>
                <Link {...link}>Open conversation</Link>
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function WorkspaceActivity({
  userId,
  organizationId,
  presence,
}: {
  userId: string;
  organizationId: string;
  presence: readonly HeaderAgentActivity[];
}) {
  const live = useRealtimeLive(organizationId);
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const statuses = useQuery({
    ...agentStatusOptions(userId, organizationId, live),
    enabled: !!catalog.data?.agents.length,
  });
  const [transcript, setTranscript] = useState<{ agent: AgentStatusView; turnId: string }>();
  const visibleStatuses =
    isAccessFailure(statuses.error) || isAccessFailure(catalog.error) ? [] : (statuses.data ?? []);
  const agents: HeaderAgentActivity[] = visibleStatuses
    .filter((status) => status.state === "working")
    .map((status) => ({
      id: status.agent.actorId,
      name: status.agent.name,
      avatar: catalog.data?.agents.find((agent) => agent.id === status.userAgentId)?.avatar ?? null,
      owner: "Your agent",
      activity: status.activity ?? undefined,
      mood: "working",
      status: (
        <ActiveAgentStatus
          userId={userId}
          organizationId={organizationId}
          status={status}
          onTranscript={(turnId) => setTranscript({ agent: status, turnId })}
        />
      ),
    }));
  const ownIds = new Set(agents.map((agent) => agent.id));
  const activeAgents = [...agents, ...presence.filter((agent) => !ownIds.has(agent.id))];
  return (
    <WorkspaceScopeContext value={{ userId, organizationId }}>
      {activeAgents.length > 0 && (
        <DesktopTitleBarContent>
          <div
            data-workspace-status-bar
            className="flex h-10 min-w-0 shrink-0 items-center justify-center bg-rail px-3 text-rail-foreground"
          >
            <HeaderActivity agents={activeAgents} />
          </div>
        </DesktopTitleBarContent>
      )}
      {transcript && (
        <PageSheet
          open
          transient
          label="Agent transcript"
          onOpenChange={(open) => {
            if (!open) setTranscript(undefined);
          }}
        >
          <ActivityTurnTranscript
            standalone
            agentId={transcript.agent.userAgentId}
            agentName={transcript.agent.agent.name}
            device={transcript.agent.device?.name}
            turnId={transcript.turnId}
            onClose={() => setTranscript(undefined)}
          />
        </PageSheet>
      )}
    </WorkspaceScopeContext>
  );
}
