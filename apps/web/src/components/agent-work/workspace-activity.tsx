import type { AgentStatusView } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { HeaderActivity, type HeaderAgentActivity } from "./conversation/header-activity";
import { ActivityTurnTranscript } from "./transcript/turn-transcript";
import { TurnStatus } from "./turns/turn-work";
import { isAccessFailure } from "@/api/access-failure";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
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
      {turns.map((turn) => (
        <TurnStatus key={turn.id} turn={turn} onTranscript={onTranscript} />
      ))}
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
  return (
    <WorkspaceScopeContext value={{ userId, organizationId }}>
      <HeaderActivity agents={[...agents, ...presence.filter((agent) => !ownIds.has(agent.id))]} />
      {transcript && (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) setTranscript(undefined);
          }}
        >
          <SheetContent showCloseButton={false} aria-describedby={undefined}>
            <SheetTitle className="sr-only">Agent transcript</SheetTitle>
            <ActivityTurnTranscript
              standalone
              agentId={transcript.agent.userAgentId}
              agentName={transcript.agent.agent.name}
              device={transcript.agent.device?.name}
              turnId={transcript.turnId}
              onClose={() => setTranscript(undefined)}
            />
          </SheetContent>
        </Sheet>
      )}
    </WorkspaceScopeContext>
  );
}
