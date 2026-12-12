import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import { useRef, type ReactNode, type RefObject } from "react";

import { RecordName } from "../requests/proposal-preview";
import { RequestCard } from "../requests/request-card";
import { TechnicalDetails } from "../work-ui";
import { TurnTimeline, TurnTimelineLoading } from "./turn-timeline";
import { isAccessFailure } from "@/api/access-failure";
import { useStopTurn } from "@/components/agent-work/turns/use-stop-turn";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PaneState } from "@/components/feedback/states/pane-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { PageHeader } from "@/components/layout/page-header";
import { PageAside } from "@/components/layout/page-layout";
import { useAsideDismiss } from "@/components/layout/page-layout/use-aside-dismiss";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { useFocusWhenCovered } from "@/hooks/use-focus-when-covered";
import { outputLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { sessionKindLabels, turnLabel, turnTone } from "@/lib/agent-work/status";
import {
  transcriptBody,
  transcriptEntries,
  type TranscriptBodyState,
} from "@/lib/agent-work/transcript/transcript";
import { usageLabel } from "@/lib/agent-work/transcript/usage";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import {
  homedAgentsOptions,
  localWorkEnabled,
  turnEventsOptions,
  turnRunsOptions,
} from "@/queries/agent-work/bridge/local";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  needsYouOptions,
  turnOptions,
} from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { Bot, ChevronRight, History, Laptop, Square, X } from "lucide-react";

function useLocalTranscript(userId: string, organizationId: string, turn?: AgentWorkTurnView) {
  const enabled = localWorkEnabled(userId) && !!turn;
  const homed = useQuery({ ...homedAgentsOptions(userId, organizationId), enabled });
  const runs = useQuery({ ...turnRunsOptions(userId, organizationId, turn?.id ?? ""), enabled });
  if (!turn) return undefined;
  if (!localWorkEnabled(userId)) return false;
  if (homed.data?.some((agent) => agent.userAgentId === turn.userAgentId)) return true;
  if (runs.data?.length) return true;
  if (homed.isPending || runs.isPending) return undefined;
  return false;
}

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

function transcriptDetails(
  turn: AgentWorkTurnView | undefined,
  requests: readonly AgentRequestView[],
  organizationId: string,
  canOpenConversation: (conversationId: string) => boolean,
) {
  if (!turn) return {};
  const openRequest = requests.find((entry) => entry.turnId === turn.id && isOpenRequest(entry));
  const sources = turn.sourceMessages.map((source) => (
    <RecordName
      key={source.messageId}
      kind="conversation"
      record={
        canOpenConversation(source.conversationId)
          ? {
              access: "visible",
              label: "The message",
              link: messageLink(organizationId, source.conversationId, source.messageId),
            }
          : { access: "hidden" }
      }
    />
  ));
  const outputs = turn.outputs.flatMap((entry) => {
    if (entry.kind !== "message") return [];
    return [
      <RecordName
        key={entry.id}
        kind="conversation"
        record={
          canOpenConversation(entry.conversationId)
            ? { access: "visible", label: "The reply", link: outputLink(organizationId, entry) }
            : { access: "hidden" }
        }
      />,
    ];
  });
  return {
    label: <TranscriptLabel turn={turn} openRequest={openRequest} />,
    startedAt: turn.startedAt ?? turn.createdAt,
    session: sessionKindLabels[turn.sessionKind],
    wakeReason: turn.wakeReasons.join(" · ") || undefined,
    usage: usageLabel(turn.usage),
    diagnostic: turn.error?.trim() || undefined,
    sources: sources.length ? sources : undefined,
    outputs: outputs.length ? outputs : undefined,
  };
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-4">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap gap-x-2 wrap-anywhere">{children}</dd>
    </div>
  );
}

function TranscriptContent({ details, children }: { details: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {details}
      {children}
    </div>
  );
}

function TranscriptBody({
  body,
  onRetry,
  details,
  timeline,
}: {
  body: TranscriptBodyState;
  onRetry: () => void;
  details: ReactNode;
  timeline: ReactNode;
}) {
  switch (body.kind) {
    case "unavailable":
      return <PaneState label={body.reason} />;
    case "timeline":
      return <TranscriptContent details={details}>{timeline}</TranscriptContent>;
    case "elsewhere":
      return (
        <TranscriptContent details={details}>
          <div className="flex flex-1 items-center justify-center px-5 py-4">
            <ContentNotice
              variant="compact"
              icon={Laptop}
              title="The transcript is on another desktop"
              description={body.notice}
            />
          </div>
        </TranscriptContent>
      );
    case "removed":
      return (
        <TranscriptContent details={details}>
          <div className="flex flex-1 items-center justify-center px-5 py-4">
            <ContentNotice
              variant="compact"
              icon={History}
              title="Older steps were removed"
              description="Desktops keep a turn’s steps for 90 days after it ends. Its replies and run details stay."
            />
          </div>
        </TranscriptContent>
      );
    case "loading":
      return (
        <div
          role="status"
          aria-label="Loading transcript"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div aria-hidden="true">
            <dl className="grid gap-1.5 border-b px-5 py-3 text-xs">
              <Detail label="Started">
                <SkeletonText width="8rem" />
              </Detail>
              <Detail label="Usage">
                <SkeletonText width="6rem" />
              </Detail>
            </dl>
            <TurnTimelineLoading />
          </div>
        </div>
      );
    case "error":
      return <PaneState label="Transcript unavailable" error={body.error} onRetry={onRetry} />;
  }
}

function TurnTranscript({
  standalone = false,
  turn,
  turnLoading,
  turnError,
  onRetryTurn,
  agentName,
  device,
  requests,
  unavailable,
  onClose,
}: {
  standalone?: boolean;
  turn?: AgentWorkTurnView;
  turnLoading: boolean;
  turnError: Error | null;
  onRetryTurn: () => void;
  agentName: string;
  device?: string;
  requests: readonly AgentRequestView[];
  unavailable?: string;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const live = !!turn && liveTurnStatuses.includes(turn.status);
  const hidden = turn?.placeVisible === false;
  const local = useLocalTranscript(userId, organizationId, hidden ? undefined : turn);
  const events = useQuery({
    ...turnEventsOptions(userId, organizationId, turn?.id),
    enabled: !hidden && !unavailable && local === true,
  });
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  const close = useRef<HTMLButtonElement>(null);
  useAsideDismiss(onClose, !standalone, "Agent transcript");
  const canOpenConversation = (conversationId: string) =>
    conversations.data?.some((conversation) => conversation.id === conversationId) ?? false;
  const request = (id: string) => requests.find((entry) => entry.id === id);
  const { label, startedAt, session, wakeReason, usage, diagnostic, sources, outputs } =
    transcriptDetails(turn, requests, organizationId, canOpenConversation);
  const Frame = standalone ? "section" : PageAside;
  return (
    <Frame
      aria-label="Agent transcript"
      className={standalone ? "flex min-h-0 flex-1 flex-col" : undefined}
    >
      {!standalone && <TranscriptFocus target={close} />}
      <PageHeader
        variant="pane"
        icon={<Bot aria-hidden="true" />}
        title={`${agentName} · transcript`}
        actions={
          <>
            {label}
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
            : unavailable,
          device,
          turn: { loading: turnLoading, loaded: !!turn, finishedAt: turn?.finishedAt },
          local,
          events: { loaded: !!events.data, pending: events.isPending },
          error: turnError ?? events.error,
        })}
        onRetry={() => {
          onRetryTurn();
          if (turn && local) void events.refetch();
        }}
        details={
          <div className="border-b px-5 py-3">
            <Collapsible className="group/run" defaultOpen={!!diagnostic}>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="disclosure" size="xs" className="-ml-2">
                  <ChevronRight
                    aria-hidden="true"
                    className="transition-transform duration-150 ease-out group-data-[state=open]/run:rotate-90 motion-reduce:transition-none"
                  />
                  Run details
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <dl className="grid gap-1.5 pt-2 text-xs">
                  {startedAt && (
                    <Detail label="Started">
                      <Timestamp value={startedAt} format="datetime" />
                    </Detail>
                  )}
                  {session && <Detail label="Session">{session}</Detail>}
                  {wakeReason && <Detail label="Why">{wakeReason}</Detail>}
                  {sources && <Detail label="From">{sources}</Detail>}
                  {outputs && <Detail label="Output">{outputs}</Detail>}
                  <Detail label="Usage">{usage ?? "Unavailable"}</Detail>
                  {diagnostic && (
                    <Detail label="Error">
                      <TechnicalDetails>{diagnostic}</TechnicalDetails>
                    </Detail>
                  )}
                </dl>
              </CollapsibleContent>
            </Collapsible>
          </div>
        }
        timeline={
          turn?.placeVisible &&
          events.data && (
            <TurnTimeline
              entries={transcriptEntries(events.data, live)}
              outputLink={({ output }) =>
                output.kind !== "message" || canOpenConversation(output.conversationId)
                  ? outputLink(organizationId, output)
                  : undefined
              }
              renderRequest={(requestId) => {
                const found = request(requestId);
                return found && <RequestCard request={found} />;
              }}
            />
          )
        }
      />
    </Frame>
  );
}

function TranscriptFocus({ target }: { target: RefObject<HTMLElement | null> }) {
  useFocusWhenCovered(target);
  return null;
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
  const turn = found.data?.userAgentId === agentId ? found.data : undefined;
  const gone = (found.isSuccess && !turn) || isAccessFailure(found.error);
  return (
    <TurnTranscript
      standalone={standalone}
      turn={turn}
      turnLoading={found.isPending}
      turnError={found.error}
      onRetryTurn={() => void found.refetch()}
      agentName={agentName}
      device={device}
      requests={needsYou.data?.requests ?? []}
      unavailable={gone ? "This work is no longer available." : undefined}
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
  const turn = work.data;
  const agent = conversation.members.find(
    (member) => member.type === "agent" && member.agentId === turn?.userAgentId,
  );
  const status = statuses.data?.find((entry) => entry.userAgentId === turn?.userAgentId);
  return (
    <TurnTranscript
      turn={turn}
      turnLoading={work.isPending}
      turnError={work.error}
      onRetryTurn={() => void work.refetch()}
      agentName={agent?.name ?? status?.agent.name ?? "Agent"}
      device={status?.device?.name}
      requests={requests.data ?? []}
      unavailable={isAccessFailure(work.error) ? "This work is no longer available." : undefined}
      onClose={onClose}
    />
  );
}
