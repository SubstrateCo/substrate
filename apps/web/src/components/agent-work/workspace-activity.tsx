import type { AgentStatusView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { HeaderActivity, type HeaderAgentActivity } from "./conversation/header-activity";
import { ActivityTurnTranscript } from "./transcript/turn-transcript";
import { useStopTurn } from "./turns/use-stop-turn";
import { isAccessFailure } from "@/api/access-failure";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-frame";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { PersonRow } from "@/components/people/person-row";
import { Button } from "@/components/ui/button";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { turnWorkLink } from "@/lib/agent-work/links";
import { agentStatus, turnLabel } from "@/lib/agent-work/status";
import { formatDuration } from "@/lib/agent-work/time";
import { agentActivityOptions, agentStatusOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";
import { ArrowUpRight, ScrollText, Square } from "lucide-react";

function WorkspaceTurnLabel({ turn }: { turn: AgentWorkTurnView }) {
  const now = useNow(true);
  const status = turnLabel(turn, now);
  const activity = turn.status === "running" && turn.activity ? turn.activity : null;
  const elapsed = formatDuration(now - Date.parse(turn.startedAt ?? turn.createdAt));
  return (
    <span
      className="flex min-w-0 items-center gap-1 text-xs"
      aria-label={activity ? `${status}: ${activity}` : status}
      title={activity ? `${status}: ${activity}` : status}
    >
      <span className="truncate text-primary">{activity ?? status}</span>
      {activity && <span className="shrink-0 text-muted-foreground tabular-nums">· {elapsed}</span>}
    </span>
  );
}

function WorkspaceTurnActions({
  userId,
  organizationId,
  turn,
  link,
  onTranscript,
}: {
  userId: string;
  organizationId: string;
  turn: AgentWorkTurnView;
  link: ReturnType<typeof turnWorkLink>;
  onTranscript: (turnId: string) => void;
}) {
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  return (
    <div role="group" aria-label="Run actions" className="flex shrink-0 items-center gap-0.5">
      {link && (
        <IconAction
          label="Open conversation"
          asChild
          // oxlint-disable-next-line shadcn/no-restyle -- Keep compact desktop actions and full touch targets.
          className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          <Link {...link}>
            <ArrowUpRight aria-hidden="true" />
          </Link>
        </IconAction>
      )}
      <IconAction
        label="Open transcript"
        onClick={() => onTranscript(turn.id)}
        // oxlint-disable-next-line shadcn/no-restyle -- Keep compact desktop actions and full touch targets.
        className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
      >
        <ScrollText aria-hidden="true" />
      </IconAction>
      {(onStop || stopping) && (
        <ActionTooltip label="Stop run">
          <PendingButton
            type="button"
            size="icon-sm"
            variant="destructive-ghost"
            aria-label="Stop run"
            pending={stopping}
            onClick={onStop}
            // oxlint-disable-next-line shadcn/no-restyle -- Preserve the red Stop action and a full touch target.
            className="data-[size^=icon]:text-destructive [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          >
            <Square aria-hidden="true" />
          </PendingButton>
        </ActionTooltip>
      )}
    </div>
  );
}

function ActiveAgentRow({
  userId,
  organizationId,
  status,
  onTranscript,
  avatar,
}: {
  userId: string;
  organizationId: string;
  status: AgentStatusView;
  onTranscript: (turnId: string) => void;
  avatar: AgentAvatarCode | null;
}) {
  // This component mounts inside the open popover, not for each agent in the app header.
  const activity = useInfiniteQuery(
    agentActivityOptions(userId, organizationId, status.userAgentId),
  );
  const turns = activity.data?.pages[0]?.currentTurns.filter((turn) => isWorkingTurn(turn)) ?? [];
  let detail: ReactNode = (
    <span className="text-xs text-muted-foreground">{agentStatus(status).label}</span>
  );
  if (activity.error) {
    detail = (
      <Button variant="link" size="xs" onClick={() => void activity.refetch()}>
        Try again
      </Button>
    );
  } else if (turns.length) {
    detail = (
      <div className="flex min-w-0 flex-col gap-1">
        {turns.map((turn) => (
          <WorkspaceTurnLabel key={turn.id} turn={turn} />
        ))}
      </div>
    );
  }
  return (
    <PersonRow
      actor={{ kind: "agent", name: status.agent.name, avatar }}
      mood="working"
      status={detail}
      actions={
        !activity.error && turns.length > 0 ? (
          <div className="flex flex-col gap-1">
            {turns.map((turn) => {
              const session = activity.data?.pages[0]?.sessions.find(
                (entry) => entry.id === turn.sessionId,
              );
              const link = turnWorkLink(organizationId, turn, session);
              return (
                <WorkspaceTurnActions
                  key={turn.id}
                  userId={userId}
                  organizationId={organizationId}
                  turn={turn}
                  link={link}
                  onTranscript={onTranscript}
                />
              );
            })}
          </div>
        ) : undefined
      }
    />
  );
}

export function WorkspaceActivity({
  userId,
  organizationId,
  presence,
  owner,
}: {
  userId: string;
  organizationId: string;
  presence: readonly HeaderAgentActivity[];
  owner: NonNullable<HeaderAgentActivity["owner"]>;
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
      owner,
      mood: "working",
      status: agentStatus(status).label,
      row: (
        <ActiveAgentRow
          key={status.agent.actorId}
          userId={userId}
          organizationId={organizationId}
          status={status}
          avatar={
            catalog.data?.agents.find((agent) => agent.id === status.userAgentId)?.avatar ?? null
          }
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
            className="flex min-w-0 shrink-0 items-center justify-center"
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
