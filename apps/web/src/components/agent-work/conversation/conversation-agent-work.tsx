import type {
  AgentRequestView,
  AgentStatusView,
  AgentWorkItemView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useCallback, useRef, useState, type ReactNode } from "react";

import { RequestCard } from "../requests/request-card";
import { InboxReceipt, TurnLabel, TurnStatus, TurnWork } from "../turns/turn-work";
import { WorkIndicator } from "../work-ui";
import { AgentWorkContext, type AgentWorkRenderer } from "./agent-work-context";
import { ComposerNotice, type ComposerNoticeLine } from "./composer-notice";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useVisibilityReport } from "@/hooks/use-visibility-report";
import { attentionEntries } from "@/lib/agent-work/attention/inbox";
import { attentionNoticeLabel, attentionNotices } from "@/lib/agent-work/attention/notices";
import { noticeLines, noticeThread } from "@/lib/agent-work/conversation/composer-notice";
import { conversationAgents } from "@/lib/agent-work/conversation/conversation-agents";
import {
  itemPlacements,
  queuedReplyItems,
  requestPlacements,
  turnPlacements,
} from "@/lib/agent-work/conversation/placement";
import { proposalSourceLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import {
  agentStatus,
  noDesktopLabel,
  queueAhead,
  turnMood,
  turnTone,
  waits,
} from "@/lib/agent-work/status";
import type { Conversation } from "@/lib/messaging/conversations";
import { agentLink } from "@/lib/navigation/record-links";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  conversationWorkOptions,
  needsYouOptions,
} from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { CornerUpLeft } from "lucide-react";

export type TurnVisibilityChange = (turnId: string, element: Element, visible: boolean) => void;

function useVisibleTurnStatuses() {
  const [visible, setVisible] = useState<ReadonlyMap<string, ReadonlySet<Element>>>(
    new Map<string, ReadonlySet<Element>>(),
  );
  const onVisibilityChange: TurnVisibilityChange = useCallback((turnId, element, inView) => {
    setVisible((previous) => {
      const elements = previous.get(turnId) ?? new Set<Element>();
      if (previous.has(turnId) && elements.has(element) === inView) return previous;
      const nextElements = new Set(elements);
      if (inView) nextElements.add(element);
      else nextElements.delete(element);
      const next = new Map(previous);
      next.set(turnId, nextElements);
      return next;
    });
  }, []);
  const offscreen = new Set(
    [...visible].flatMap(([turnId, elements]) => (elements.size === 0 ? [turnId] : [])),
  );
  const visibleIds = new Set(
    [...visible].flatMap(([turnId, elements]) => (elements.size > 0 ? [turnId] : [])),
  );
  return { offscreen, visibleIds, onVisibilityChange };
}

const lastControl = (element: Element) =>
  [...element.querySelectorAll("button:not(:disabled), input:not(:disabled)")].at(-1);

function AttentionTarget({
  id,
  onVisibilityChange,
  children,
}: {
  id: string;
  onVisibilityChange: TurnVisibilityChange;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useVisibilityReport(ref, id, onVisibilityChange, { threshold: 1, target: lastControl });
  return (
    <div ref={ref} data-attention-target={id}>
      {children}
    </div>
  );
}

function messageWorkLookups(
  turns: readonly AgentWorkTurnView[],
  items: readonly AgentWorkItemView[],
  requests: readonly AgentRequestView[],
  agentOf: (item: AgentWorkItemView) => string,
) {
  const openRequests = new Map<string, AgentRequestView>();
  for (const request of requests)
    if (isOpenRequest(request) && !openRequests.has(request.turnId))
      openRequests.set(request.turnId, request);
  const outputs = new Set(
    turns.flatMap((turn) =>
      turn.outputs.flatMap((entry) => (entry.kind === "message" ? [entry.id] : [])),
    ),
  );
  const itemsByAgent = new Map<string, AgentWorkItemView[]>();
  const uncertainIds: string[] = [];
  for (const item of items) {
    if (item.status === "uncertain") uncertainIds.push(item.id);
    const agentId = agentOf(item);
    const list = itemsByAgent.get(agentId);
    if (list) list.push(item);
    else itemsByAgent.set(agentId, [item]);
  }
  return {
    openRequest: (turnId: string) => openRequests.get(turnId),
    outputs,
    itemsByAgent,
    uncertainIds,
  };
}

function uncertainItemsForTurn(turn: AgentWorkTurnView, uncertainIds: readonly string[]) {
  if (turn.attentionReason !== "uncertain_input" || !uncertainIds.length) return undefined;
  const turnItems = new Set(turn.itemIds);
  return uncertainIds.filter((id) => turnItems.has(id));
}

function statusIndex(statuses: readonly AgentStatusView[] | undefined) {
  if (!statuses?.length) return undefined;
  const index = new Map<string, AgentStatusView>();
  for (const status of statuses)
    if (!index.has(status.userAgentId)) index.set(status.userAgentId, status);
  return index;
}

export function ConversationAgentWork({
  conversation,
  onTranscript,
  children,
}: {
  conversation: Conversation;
  onTranscript: (turnId: string) => void;
  children: ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { offscreen, onVisibilityChange } = useVisibleTurnStatuses();
  const attentionVisibility = useVisibleTurnStatuses();
  const { data: catalog } = useQuery(agentCatalogQueryOptions(userId));
  const { data: needsYou } = useQuery(needsYouOptions(userId, organizationId));
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  const work = useQuery(conversationWorkOptions(userId, organizationId, conversation.id));
  const requests = useQuery(conversationRequestsOptions(userId, organizationId, conversation.id));
  // Deleted agents retain conversation turns and requests, but have no live status.
  const statusQuery = useQuery({
    ...agentStatusOptions(userId, organizationId),
    enabled: !!catalog?.agents.length,
  });
  const statuses = catalog?.agents.length ? statusQuery.data : undefined;
  const statusByAgent = statusIndex(statuses);
  const turns = work.data?.turns ?? [];
  const sessions = new Map((work.data?.sessions ?? []).map((session) => [session.id, session]));
  const items = work.data?.items ?? [];

  const agents = conversationAgents({
    conversationId: conversation.id,
    members,
    turns,
    requests: requests.data ?? [],
    statuses: statuses ?? [],
  });
  const name = (agentId: string) =>
    agents.find((agent) => agent.agentId === agentId)?.name ?? "Agent";
  const avatarOf = (agentId: string) =>
    catalog?.agents.find((agent) => agent.id === agentId)?.avatar ?? null;
  function forMessages(
    messageIds?: ReadonlySet<string>,
    threadId?: string | null,
  ): AgentWorkRenderer {
    const { placements, anchors } = turnPlacements(
      turns,
      conversation.id,
      items,
      messageIds,
      threadId,
    );
    const waitingItems = itemPlacements(items, turns, conversation.id);
    const { cards, backlinks } = requestPlacements(requests.data ?? [], anchors, conversation.id);
    const agentOf = (item: AgentWorkItemView) => sessions.get(item.sessionId)?.userAgentId ?? "";
    const { openRequest, outputs, itemsByAgent, uncertainIds } = messageWorkLookups(
      turns,
      items,
      requests.data ?? [],
      agentOf,
    );
    const queuedReplies = queuedReplyItems(items);
    const replyTurn = (messageId: string) =>
      outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;

    const notice = (threadId: string | null) => {
      const attention = attentionNotices(
        attentionEntries(needsYou).filter((entry) => {
          if (threadId === null) return true;
          if (entry.kind !== "request" || entry.request.place.access !== "visible") return false;
          return (
            entry.request.place.conversationId === conversation.id &&
            entry.request.place.threadId === threadId
          );
        }),
        attentionVisibility.visibleIds,
      ).map(({ agent, entries }): ComposerNoticeLine => {
        return {
          key: agent.id,
          agentName: agent.name,
          avatar: avatarOf(agent.id),
          tone: "attention",
          label: attentionNoticeLabel(entries),
          attentionIds: entries.map((entry) => entry.id),
        };
      });
      const lines = noticeLines({
        conversationId: conversation.id,
        threadId,
        agents,
        turns,
        threadOf: (turn) =>
          noticeThread(
            sessions.get(turn.sessionId)?.origin?.threadId ?? null,
            anchors.get(turn.id),
          ),
        statuses: statusByAgent,
      })
        .filter(
          (line) =>
            line.kind !== "turn" ||
            (offscreen.has(line.turn.id) &&
              line.turn.status !== "needs_attention" &&
              !openRequest(line.turn.id)),
        )
        .map((line): ComposerNoticeLine => {
          const { agentId, name: agentName } = line.agent;
          const avatar = avatarOf(agentId);
          if (line.kind === "turn") {
            const request = openRequest(line.turn.id);
            return {
              key: agentId,
              turnId: line.turn.id,
              agentName,
              avatar,
              tone: turnTone(line.turn, request),
              mood: turnMood(line.turn, request),
              label: <TurnLabel turn={line.turn} openRequest={request} />,
              status: (
                <TurnStatus turn={line.turn} openRequest={request} onTranscript={onTranscript} />
              ),
            };
          }
          if (line.kind === "no_desktop")
            return {
              key: agentId,
              agentName,
              avatar,
              tone: "idle",
              label: noDesktopLabel,
              link: {
                link: agentLink(organizationId, agentId, { settings: "running" }),
                label: "Choose a desktop",
              },
            };
          const status = agentStatus(line.status);
          return {
            key: agentId,
            agentName,
            avatar,
            ...status,
            mood: status.tone === "working" ? "working" : null,
          };
        });
      return <ComposerNotice lines={lines} attention={attention} />;
    };

    return {
      forMessages,
      // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
      work: (message) => {
        const placed = placements.get(message.id) ?? [];
        const requestCards = cards.get(message.id) ?? [];
        const waiting = waitingItems.get(message.id) ?? [];
        const created = backlinks.get(message.id) ?? [];
        const empty = [placed, requestCards, waiting, created].every((list) => !list.length);
        if (empty) return null;
        return (
          <>
            {created.map((request) => {
              const link = proposalSourceLink(organizationId, request);
              return (
                <div key={`b${request.id}`} className="pr-4 pl-16">
                  <p className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <CornerUpLeft aria-hidden="true" className="size-3.5 shrink-0" />
                    <span>You approved this</span>
                    {link?.link && link.label ? (
                      <Link
                        {...link.link}
                        className="min-w-0 truncate font-medium text-primary hover:underline"
                      >
                        from {link.label}
                      </Link>
                    ) : (
                      <span>from a conversation you can’t open</span>
                    )}
                  </p>
                </div>
              );
            })}
            {waiting.map((item) => {
              const asReply = queuedReplies.has(item.id);
              if (waits(item) && !asReply) return null;
              const agentId = agentOf(item);
              const sameAgent = itemsByAgent.get(agentId) ?? [];
              const status = statusByAgent?.get(agentId);
              return (
                <div key={item.id} className={asReply ? undefined : "pr-4 pl-16"}>
                  <InboxReceipt
                    item={item}
                    agentId={agentId}
                    asReply={asReply}
                    context={{
                      agentName: name(agentId),
                      ahead: queueAhead(item, sameAgent),
                      busy: status?.state === "working",
                      device: status?.device,
                    }}
                  />
                </div>
              );
            })}
            {placed.map((turn) => {
              const body = (
                <TurnWork
                  key={turn.id}
                  turn={turn}
                  agentName={name(turn.userAgentId)}
                  underReply={message.fromAgent}
                  openRequest={openRequest(turn.id)}
                  uncertainItemIds={uncertainItemsForTurn(turn, uncertainIds)}
                  onTranscript={onTranscript}
                  onVisibilityChange={onVisibilityChange}
                />
              );
              return turn.status === "needs_attention" ? (
                <AttentionTarget
                  key={turn.id}
                  id={`turn:${turn.id}`}
                  onVisibilityChange={attentionVisibility.onVisibilityChange}
                >
                  {body}
                </AttentionTarget>
              ) : (
                body
              );
            })}
            {requestCards.map((request) => (
              <div key={request.id} className="pr-4 pl-16">
                <AttentionTarget
                  id={`request:${request.id}`}
                  onVisibilityChange={attentionVisibility.onVisibilityChange}
                >
                  <RequestCard request={request} />
                </AttentionTarget>
              </div>
            ))}
          </>
        );
      },
      status: (messageId) =>
        placements
          .get(messageId)
          ?.map((turn) => (
            <TurnStatus
              key={turn.id}
              turn={turn}
              openRequest={openRequest(turn.id)}
              onTranscript={onTranscript}
              onVisibilityChange={onVisibilityChange}
            />
          )),
      // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
      badge: (messageId) => {
        const turn = replyTurn(messageId);
        if (!turn) return null;
        return <WorkIndicator tone={turnTone(turn, openRequest(turn.id))} />;
      },
      mood: (messageId) => {
        const turn = replyTurn(messageId);
        return turn ? turnMood(turn, openRequest(turn.id)) : null;
      },
      pendingReply: (messageId) =>
        !!placements.get(messageId)?.length ||
        (waitingItems.get(messageId) ?? []).some((item) => queuedReplies.has(item.id)),
      notice,
    };
  }
  return <AgentWorkContext.Provider value={forMessages()}>{children}</AgentWorkContext.Provider>;
}
