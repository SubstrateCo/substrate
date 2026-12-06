import type {
  AgentRequestView,
  AgentStatusView,
  AgentWorkItemView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { RequestCard } from "../requests/request-card";
import { PresenceReply } from "../turns/pending-reply";
import { InboxReceipt, TurnLabel, TurnStatus, TurnWork } from "../turns/turn-work";
import { WorkIndicator } from "../work-ui";
import { AgentWorkContext, type AgentWorkRenderer } from "./agent-work-context";
import { createAgentWorkStore } from "./agent-work-store";
import { ComposerNotice, type ComposerNoticeLine } from "./composer-notice";
import {
  createTurnVisibility,
  useVisibleTurns,
  type TurnVisibility,
  type TurnVisibilityChange,
} from "./turn-visibility";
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
import {
  presencePlacements,
  presenceStatus,
  presenceThread,
} from "@/lib/agent-work/conversation/presence";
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
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  conversationWorkOptions,
  needsYouOptions,
} from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";
import { CornerUpLeft } from "lucide-react";

/** Reads which turns are in view, so scrolling re-renders only the notice. */
function VisibleTurns({
  turns,
  attention,
  children,
}: {
  turns: TurnVisibility;
  attention: TurnVisibility;
  children: (offscreen: ReadonlySet<string>, attentionVisible: ReadonlySet<string>) => ReactNode;
}) {
  const { offscreen } = useVisibleTurns(turns);
  const { visibleIds } = useVisibleTurns(attention);
  return children(offscreen, visibleIds);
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

type MessageRenderer = Omit<AgentWorkRenderer, "forMessages">;

/**
 * Adds `forMessages`, which narrows the renderer to a message set. It lives outside the component
 * because a renderer that returns itself stops the React Compiler from memoising the component,
 * and then every consumer in every message row re-renders on each render of the pane.
 */
function narrowable(
  build: (messageIds?: ReadonlySet<string>, threadId?: string | null) => MessageRenderer,
  messageIds?: ReadonlySet<string>,
  threadId?: string | null,
): AgentWorkRenderer {
  return {
    ...build(messageIds, threadId),
    forMessages: (ids, thread) => narrowable(build, ids, thread),
  };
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
  const [turnVisibility] = useState(createTurnVisibility);
  const [attentionVisibility] = useState(createTurnVisibility);
  const onVisibilityChange = turnVisibility.change;
  const { data: catalog } = useQuery(agentCatalogQueryOptions(userId));
  const { data: needsYou } = useQuery(needsYouOptions(userId, organizationId));
  const realtimeLive = useRealtimeLive(organizationId);
  const work = useQuery(conversationWorkOptions(userId, organizationId, conversation.id));
  const requests = useQuery(conversationRequestsOptions(userId, organizationId, conversation.id));
  // Deleted agents retain conversation turns and requests, but have no live status.
  const statusQuery = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: !!catalog?.agents.length,
  });
  const statusData = statusQuery.data;
  const needingAgents = useNeedsYouAgents(needsYou, statusQuery);
  // Values the renderer captures come after the last hook, so the compiler can memoise them.
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  const statuses = catalog?.agents.length ? statusData : undefined;
  const statusByAgent = statusIndex(statuses);
  const turns = work.data?.turns ?? [];
  const sessions = new Map((work.data?.sessions ?? []).map((session) => [session.id, session]));
  const items = work.data?.items ?? [];
  // Agents working here whose work is not in this reader's owner views: every reader gets them.
  const presence = work.data?.presence ?? [];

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
  ): MessageRenderer {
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
    const { anchored: presenceAt, unanchored: presenceElsewhere } = presencePlacements(
      presence,
      messageIds,
      threadId,
    );
    const replyTurn = (messageId: string) =>
      outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;
    const pendingReply = (messageId: string) =>
      !!placements.get(messageId)?.length ||
      presenceAt.has(messageId) ||
      (waitingItems.get(messageId) ?? []).some((item) => queuedReplies.has(item.id));

    const notice = (threadId: string | null) => (
      <VisibleTurns turns={turnVisibility} attention={attentionVisibility}>
        {(offscreen, attentionVisible) => noticeFor(threadId, offscreen, attentionVisible)}
      </VisibleTurns>
    );
    const noticeFor = (
      threadId: string | null,
      offscreen: ReadonlySet<string>,
      attentionVisible: ReadonlySet<string>,
    ) => {
      const attention = attentionNotices(
        attentionEntries(needsYou, needingAgents).filter((entry) => {
          if (threadId === null) return true;
          if (entry.kind !== "request" || entry.request.place.access !== "visible") return false;
          return (
            entry.request.place.conversationId === conversation.id &&
            entry.request.place.threadId === threadId
          );
        }),
        attentionVisible,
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
      // Other people's agents whose anchor this pane does not list.
      const present = presenceElsewhere
        .filter((entry) => presenceThread(entry) === threadId)
        .map((entry): ComposerNoticeLine => {
          const { tone, mood, label } = presenceStatus(entry);
          return {
            key: `presence:${entry.agent.actorId}:${entry.anchorMessageId ?? ""}`,
            agentName: entry.agent.name,
            avatar: entry.agent.avatar,
            tone,
            mood,
            label,
          };
        });
      return <ComposerNotice lines={[...lines, ...present]} attention={attention} />;
    };

    return {
      // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
      work: (message) => {
        const placed = placements.get(message.id) ?? [];
        const requestCards = cards.get(message.id) ?? [];
        const waiting = waitingItems.get(message.id) ?? [];
        const created = backlinks.get(message.id) ?? [];
        const present = presenceAt.get(message.id) ?? [];
        const empty = [placed, requestCards, waiting, created, present].every(
          (list) => !list.length,
        );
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
                  onVisibilityChange={attentionVisibility.change}
                >
                  {body}
                </AttentionTarget>
              ) : (
                body
              );
            })}
            {present.map((entry) => (
              <PresenceReply key={`p${entry.agent.actorId}`} presence={entry} />
            ))}
            {requestCards.map((request) => (
              <div key={request.id} className="pr-4 pl-16">
                <AttentionTarget
                  id={`request:${request.id}`}
                  onVisibilityChange={attentionVisibility.change}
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
      pendingReply,
      pendingKey: [...new Set([...placements.keys(), ...waitingItems.keys(), ...presenceAt.keys()])]
        .filter(pendingReply)
        .sort()
        .join("\n"),
      // Every value that `work`, `status`, `badge` and `mood` read for the message, so a message
      // whose values did not change keeps its slots as they are.
      view: (messageId) => {
        const placed = placements.get(messageId) ?? [];
        const turn = replyTurn(messageId);
        const shared = [organizationId, onTranscript, onVisibilityChange];
        return {
          mood: turn ? turnMood(turn, openRequest(turn.id)) : null,
          badge: turn ? turnTone(turn, openRequest(turn.id)) : null,
          status: [...shared, ...placed.flatMap((entry) => [entry, openRequest(entry.id)])],
          work: [
            ...shared,
            ...(backlinks.get(messageId) ?? []),
            ...(waitingItems.get(messageId) ?? []).flatMap((item) => {
              const agentId = agentOf(item);
              const status = statusByAgent?.get(agentId);
              return [
                item,
                queuedReplies.has(item.id),
                name(agentId),
                queueAhead(item, itemsByAgent.get(agentId) ?? []),
                status?.state,
                status?.device,
              ];
            }),
            ...placed.flatMap((entry) => [
              entry,
              name(entry.userAgentId),
              openRequest(entry.id),
              uncertainItemsForTurn(entry, uncertainIds)?.join(" "),
            ]),
            ...(cards.get(messageId) ?? []),
            ...(presenceAt.get(messageId) ?? []),
          ],
        };
      },
      notice,
    };
  }
  const value = narrowable(forMessages);
  const [store] = useState(() => createAgentWorkStore(value));
  useLayoutEffect(() => store.set(value), [store, value]);
  return <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>;
}
