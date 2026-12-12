import type { AgentStatusView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { HeaderActivity, type HeaderAgentActivity } from "./conversation/header-activity";
import { ActivityTurnTranscript } from "./transcript/turn-transcript";
import { useStopTurn } from "./turns/use-stop-turn";
import { WorkspaceAgentActivity } from "./workspace-agent-activity";
import { isAccessFailure } from "@/api/access-failure";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-frame";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { Button } from "@/components/ui/button";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { agentStatus, turnLabel } from "@/lib/agent-work/status";
import { formatDuration } from "@/lib/agent-work/time";
import { workspaceTurnLocation } from "@/lib/agent-work/workspace-location";
import { windowBridge } from "@/lib/desktop/bridges";
import { agentActivityOptions, agentStatusOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import {
  ArrowRight,
  FileText,
  Hash,
  ListTodo,
  LockKeyhole,
  MessageCircle,
  MessagesSquare,
  Square,
} from "lucide-react";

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
  onTranscript,
}: {
  userId: string;
  organizationId: string;
  turn: AgentWorkTurnView;
  onTranscript: (turnId: string) => void;
}) {
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  return (
    <div role="group" aria-label="Run actions" className="flex shrink-0 items-center gap-0.5">
      <IconAction
        label="Open transcript"
        onClick={() => onTranscript(turn.id)}
        // oxlint-disable-next-line shadcn/no-restyle -- Keep compact desktop actions and full touch targets.
        className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
      >
        <FileText aria-hidden="true" />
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
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const page = activity.data?.pages[0];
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
  }
  return (
    <WorkspaceAgentActivity
      name={status.agent.name}
      avatar={avatar}
      fallback={detail}
      runs={
        activity.error
          ? []
          : turns.map((turn) => {
              const session = page?.sessions.find((entry) => entry.id === turn.sessionId);
              const location = workspaceTurnLocation(
                organizationId,
                turn,
                session,
                isAccessFailure(conversations.error) ? [] : (conversations.data ?? []),
                page?.subjects ?? {},
              );
              const Icon = {
                channel: Hash,
                thread: MessagesSquare,
                conversation: MessageCircle,
                hidden: LockKeyhole,
                work: ListTodo,
              }[location.icon];
              const content = (
                <>
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{location.shortLabel ?? location.label}</span>
                </>
              );
              return {
                id: turn.id,
                label: location.label,
                location: location.link ? (
                  <Link
                    {...location.link}
                    title={location.label}
                    aria-label={`Open ${location.label}`}
                    className="flex min-w-0 items-center gap-1 text-sm font-medium hover:underline"
                  >
                    {content}
                    <ArrowRight
                      aria-hidden="true"
                      className="ml-auto size-3 shrink-0 text-muted-foreground"
                    />
                  </Link>
                ) : (
                  <span
                    title={location.label}
                    className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground"
                  >
                    {content}
                  </span>
                ),
                activity: <WorkspaceTurnLabel turn={turn} />,
                actions: (
                  <WorkspaceTurnActions
                    userId={userId}
                    organizationId={organizationId}
                    turn={turn}
                    onTranscript={onTranscript}
                  />
                ),
              };
            })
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
            <HeaderActivity agents={activeAgents} surface={windowBridge() ? "rail" : "surface"} />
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
