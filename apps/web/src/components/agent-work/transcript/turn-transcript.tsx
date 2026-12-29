import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useRef, type ReactNode, type RefObject } from "react";

import { RequestCard } from "../requests/request-card";
import { useLocalTranscript, useStopTurn } from "../work-hooks";
import { TurnTimeline, TurnTimelineLoading } from "./turn-timeline";
import { isAccessFailure } from "@/api/access-failure";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageAside } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { usePageAsideDismiss } from "@/components/layout/page-layout/use-page-aside-dismiss";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFocusWhenCovered } from "@/hooks/interaction/use-focus-when-covered";
import { useNow } from "@/hooks/timing/use-now";
import { outputLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import {
  transcriptBody,
  transcriptEntries,
  type TranscriptBodyState,
} from "@/lib/agent-work/transcript/transcript";
import type { Conversation } from "@/lib/messaging/conversations";
import { turnEventsOptions } from "@/queries/agent-work/bridge/local";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  needsYouOptions,
  turnOptions,
} from "@/queries/agent-work/server";
import { useTranscriptDevice } from "@/queries/device/transcript";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { Bot, History, Laptop, Square, X } from "lucide-react";

function TranscriptLabel({
  turn,
  openRequest,
}: {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
}) {
  const now = useNow(
    !openRequest && !turn.finishedAt && (turn.status === "running" || turn.status === "waiting"),
  );
  return (
    <span
      className={cn(
        "mr-1.5 max-w-20 truncate text-xs text-muted-foreground tabular-nums sm:max-w-32",
        toneText[turnTone(turn, openRequest)],
      )}
    >
      {turnLabel(turn, now, openRequest)}
    </span>
  );
}

function TranscriptBody({
  body,
  onRetry,
  timeline,
}: {
  body: TranscriptBodyState;
  onRetry: () => void;
  timeline: ReactNode;
}) {
  if (body.kind === "unavailable") return <PaneState label={body.reason} />;
  if (body.kind === "loading")
    return (
      <div role="status" aria-label="Loading transcript" className="min-h-0 flex-1 overflow-y-auto">
        <div aria-hidden="true">
          <TurnTimelineLoading />
        </div>
      </div>
    );
  if (body.kind === "error")
    return <PaneState label="Transcript unavailable" error={body.error} onRetry={onRetry} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {body.kind === "timeline" ? (
        timeline
      ) : (
        <div className="flex flex-1 items-center justify-center px-5 py-4">
          <ContentNotice
            variant="compact"
            icon={body.kind === "elsewhere" ? Laptop : History}
            title={
              body.kind === "elsewhere"
                ? "The transcript is on another desktop"
                : "Older steps were removed"
            }
            description={
              body.kind === "elsewhere"
                ? body.notice
                : "Desktops keep a turn’s steps for 90 days after it ends. Its replies stay."
            }
          />
        </div>
      )}
    </div>
  );
}

function TranscriptFocus({ target }: { target: RefObject<HTMLElement | null> }) {
  useFocusWhenCovered(target);
  return null;
}

function TurnTranscript({
  standalone = false,
  work,
  agentId,
  agentName,
  device,
  requests,
  onClose,
}: {
  standalone?: boolean;
  work: UseQueryResult<AgentWorkTurnView>;
  agentId?: string;
  agentName: string;
  device?: string;
  requests: readonly AgentRequestView[];
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const turn = agentId === undefined || work.data?.userAgentId === agentId ? work.data : undefined;
  const unavailable =
    isAccessFailure(work.error) || (work.isSuccess && !turn)
      ? "This work is no longer available."
      : undefined;
  const live = !!turn && liveTurnStatuses.includes(turn.status);
  const hidden = turn?.placeVisible === false;
  const local = useLocalTranscript(userId, organizationId, turn);
  const executionDevice = useTranscriptDevice(organizationId, turn);
  const events = useQuery({
    ...turnEventsOptions(
      userId,
      organizationId,
      turn?.id,
      turn?.executionDeviceId ?? undefined,
      turn?.userAgentId,
    ),
    enabled: !hidden && !unavailable && local === true,
  });
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  const close = useRef<HTMLButtonElement>(null);
  usePageAsideDismiss(onClose, !standalone, "Agent transcript");
  const openRequest = requests.find((entry) => entry.turnId === turn?.id && isOpenRequest(entry));
  const Frame = standalone ? "section" : PageAside;
  return (
    <Frame
      aria-label="Agent transcript"
      className={standalone ? "flex min-h-0 flex-1 flex-col" : undefined}
    >
      {!standalone && <TranscriptFocus target={close} />}
      <PageHeader
        variant="pane"
        icon={<Bot aria-hidden="true" className="size-4 shrink-0" />}
        title={`${agentName} · transcript`}
        actions={
          <>
            {turn && <TranscriptLabel turn={turn} openRequest={openRequest} />}
            {onStop && (
              <PendingButton
                type="button"
                size="sm"
                variant="destructive-ghost"
                pending={stopping}
                onClick={onStop}
              >
                <Square aria-hidden="true" />
                Stop
              </PendingButton>
            )}
            <IconAction label="Close transcript" ref={close} type="button" onClick={onClose}>
              <X />
            </IconAction>
          </>
        }
      />
      <TranscriptBody
        body={transcriptBody({
          unavailable: hidden
            ? "You no longer have access to the source of this work."
            : (unavailable ?? (turn ? executionDevice.unavailable : undefined)),
          device: executionDevice.legacy ? device : executionDevice.name,
          turn: { loading: work.isPending, loaded: !!turn, finishedAt: turn?.finishedAt },
          local,
          events: { loaded: !!events.data, pending: events.isPending },
          error: work.error ?? events.error,
        })}
        onRetry={() => {
          void work.refetch();
          if (turn && local) void events.refetch();
        }}
        timeline={
          turn?.placeVisible &&
          events.data && (
            <TurnTimeline
              entries={transcriptEntries(events.data, live)}
              outputLink={({ output }) =>
                output.kind !== "message" ||
                conversations.data?.some((conv) => conv.id === output.conversationId)
                  ? outputLink(organizationId, output)
                  : undefined
              }
              renderRequest={(requestId) => {
                const found = requests.find((entry) => entry.id === requestId);
                return found && <RequestCard request={found} />;
              }}
            />
          )
        }
      />
    </Frame>
  );
}

export function ActivityTurnTranscript({
  standalone,
  agentId,
  agentName,
  device,
  turnId,
  onClose,
}: {
  standalone?: boolean;
  agentId: string;
  agentName: string;
  device?: string;
  turnId: string;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const found = useQuery(turnOptions(userId, organizationId, turnId));
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  return (
    <TurnTranscript
      standalone={standalone}
      work={found}
      agentId={agentId}
      agentName={agentName}
      device={device}
      requests={needsYou.data?.requests ?? []}
      onClose={onClose}
    />
  );
}

export function ConversationTurnTranscript({
  conversation,
  turnId,
  onClose,
}: {
  conversation: Conversation;
  turnId: string;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const work = useQuery(turnOptions(userId, organizationId, turnId));
  const requests = useQuery(conversationRequestsOptions(userId, organizationId, conversation.id));
  const realtimeLive = useRealtimeLive(organizationId);
  const statuses = useQuery(agentStatusOptions(userId, organizationId, realtimeLive));
  const agent = conversation.members.find(
    (member) => member.type === "agent" && member.agentId === work.data?.userAgentId,
  );
  const status = statuses.data?.find((entry) => entry.userAgentId === work.data?.userAgentId);
  return (
    <TurnTranscript
      work={work}
      agentName={agent?.name ?? status?.agent.name ?? "Agent"}
      device={status?.device?.name}
      requests={requests.data ?? []}
      onClose={onClose}
    />
  );
}
