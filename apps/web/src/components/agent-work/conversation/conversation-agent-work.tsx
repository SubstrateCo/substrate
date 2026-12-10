import type {
  AgentRequestView,
  AgentStatusView,
  AgentWorkItemView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { AgentHeaderStatus } from "../agent-header-status";
import { RequestCard } from "../requests/request-card";
import { InboxReceipt, TurnStatus, TurnWork } from "../turns/turn-work";
import { WorkIndicator } from "../work-ui";
import {
  AgentWorkContext,
  AgentWorkHeaderContext,
  type AgentWorkRenderer,
} from "./agent-work-context";
import { createAgentWorkStore } from "./agent-work-store";
import { ComposerNotice, type ComposerNoticeLine } from "./composer-notice";
import { HeaderActivity, type HeaderAgentActivity } from "./header-activity";
import {
  createPaneVisibility,
  useVisibleTurns,
  type PaneVisibility,
  type TurnVisibility,
  type TurnVisibilityChange,
} from "./turn-visibility";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useVisibilityReport } from "@/hooks/use-visibility-report";
import { attentionEntries } from "@/lib/agent-work/attention/inbox";
import { attentionNoticeLabel, attentionNotices } from "@/lib/agent-work/attention/notices";
import { noticeLines } from "@/lib/agent-work/conversation/composer-notice";
import { conversationAgents } from "@/lib/agent-work/conversation/conversation-agents";
import {
  itemPlacements,
  queuedReplyItems,
  requestPlacements,
  turnWorkThread,
  turnPlacements,
} from "@/lib/agent-work/conversation/placement";
import { presenceStatus } from "@/lib/agent-work/conversation/presence";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import {
  agentStatus,
  agentHeaderStatus,
  noDesktopLabel,
  queueAhead,
  turnMood,
  turnTone,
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
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";

/** Keeps offscreen owner decisions in the composer notice. */
function VisibleAttention({
  attention,
  children,
}: {
  attention: TurnVisibility;
  children: (attentionVisible: ReadonlySet<string>) => ReactNode;
}) {
  const { visibleIds } = useVisibleTurns(attention);
  return children(visibleIds);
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
  // An external agent's request has no turn: it shows under its own message instead.
  for (const request of requests)
    if (isOpenRequest(request) && request.turnId && !openRequests.has(request.turnId))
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
  build: (
    messageIds?: ReadonlySet<string>,
    threadId?: string | null,
    visibility?: PaneVisibility,
  ) => MessageRenderer,
  messageIds?: ReadonlySet<string>,
  threadId?: string | null,
  visibility?: PaneVisibility,
): AgentWorkRenderer {
  return {
    ...build(messageIds, threadId, visibility),
    forMessages: (ids, thread, pane) => narrowable(build, ids, thread, pane),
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
  const [defaultVisibility] = useState(createPaneVisibility);
  const { data: catalog } = useQuery(agentCatalogQueryOptions(userId));
  const conversations = useQuery(conversationsQueryOptions(organizationId)).data ?? [];
  const { data: needsYou } = useQuery(needsYouOptions(userId, organizationId));
  const realtimeLive = useRealtimeLive(organizationId);
  const work = useQuery(conversationWorkOptions(userId, organizationId, conversation.id));
  const requests = useQuery(conversationRequestsOptions(userId, organizationId, conversation.id));
  // Deleted agents retain conversation turns and requests, but have no live status. Only a
  // harness agent has a status: an external agent runs no turns here.
  const hasHarnessAgent = !!catalog?.agents.some((agent) => agent.kind === "harness");
  const statusQuery = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: hasHarnessAgent,
  });
  const statusData = statusQuery.data;
  const needingAgents = useNeedsYouAgents(needsYou, statusQuery);
  // Values the renderer captures come after the last hook, so the compiler can memoise them.
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  const statuses = hasHarnessAgent ? statusData : undefined;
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
  const paneLines = (threadId: string | null) =>
    noticeLines({
      conversationId: conversation.id,
      threadId,
      agents,
      turns,
      threadOf: (turn) =>
        turnWorkThread(turn, conversation.id, sessions.get(turn.sessionId), items),
      statuses: statusByAgent,
    });
  const ownerOf = (member: (typeof conversation.members)[number] | undefined) => {
    const owner = conversation.members.find(
      (candidate) => candidate.type === "human" && candidate.userId === member?.ownerUserId,
    );
    return owner ? `Owned by ${owner.name}` : undefined;
  };
  const queuedItemIds = queuedReplyItems(items);
  const header = (threadId: string | null) => {
    const own = paneLines(threadId).flatMap((line): HeaderAgentActivity[] => {
      if (line.kind === "no_desktop") return [];
      const agentId = line.agent.agentId;
      const member = conversation.members.find((entry) => entry.agentId === agentId);
      if (line.kind === "turn") {
        const request = (requests.data ?? []).find(
          (entry) => entry.turnId === line.turn.id && isOpenRequest(entry),
        );
        return [
          {
            id: agentId,
            name: line.agent.name,
            avatar: avatarOf(agentId),
            owner: ownerOf(member) ?? "Your agent",
            mood: turnMood(line.turn, request),
            status: (
              <TurnStatus turn={line.turn} openRequest={request} onTranscript={onTranscript} />
            ),
          },
        ];
      }
      if (
        line.status.state !== "working" ||
        line.status.liveConversationId !== conversation.id ||
        (line.status.liveThreadId ?? null) !== threadId
      )
        return [];
      const status = agentStatus(line.status);
      return [
        {
          id: agentId,
          name: line.agent.name,
          avatar: avatarOf(agentId),
          owner: ownerOf(member) ?? "Your agent",
          mood: "working",
          status: <span className="px-1 text-xs text-muted-foreground">{status.label}</span>,
        },
      ];
    });
    const shared = presence
      .filter((entry) => entry.threadId === threadId)
      .map((entry): HeaderAgentActivity => {
        const status = presenceStatus(entry);
        return {
          id: entry.agent.actorId,
          name: entry.agent.name,
          avatar: entry.agent.avatar,
          owner: ownerOf(
            conversation.members.find((member) => member.actorId === entry.agent.actorId),
          ),
          mood: status.mood,
          status: <span className="px-1 text-xs text-primary">{status.label}</span>,
        };
      });
    const queued = items.flatMap((item): HeaderAgentActivity[] => {
      const ref = item.sourceRef;
      if (ref?.source !== "owner_message" || ref.conversationId !== conversation.id) return [];
      if ((ref.threadId ?? null) !== threadId || !queuedItemIds.has(item.id)) return [];
      const agentId = sessions.get(item.sessionId)?.userAgentId;
      if (!agentId) return [];
      return [
        {
          id: agentId,
          name: name(agentId),
          avatar: avatarOf(agentId),
          owner:
            ownerOf(conversation.members.find((member) => member.agentId === agentId)) ??
            "Your agent",
          mood: "waiting",
          status: (
            <InboxReceipt
              item={item}
              context={{
                agentName: name(agentId),
                ahead: queueAhead(
                  item,
                  items.filter((entry) => sessions.get(entry.sessionId)?.userAgentId === agentId),
                ),
                busy: statusByAgent?.get(agentId)?.state === "working",
                device: statusByAgent?.get(agentId)?.device,
              }}
            />
          ),
        },
      ];
    });
    const dmAgent = conversation.kind === "agent_dm" && threadId === null ? members[0] : undefined;
    const dmStatus = dmAgent && statusByAgent?.get(dmAgent.agentId);
    const dmHeader = dmStatus && agentHeaderStatus(dmStatus, conversation.id);
    return (
      <>
        {dmHeader && <AgentHeaderStatus status={dmHeader} conversations={conversations} />}
        <HeaderActivity agents={[...own, ...shared, ...queued]} thread={threadId !== null} />
      </>
    );
  };
  function forMessages(
    messageIds?: ReadonlySet<string>,
    threadId?: string | null,
    visibility: PaneVisibility = defaultVisibility,
  ): MessageRenderer {
    const { turns: turnVisibility, attention: attentionVisibility } = visibility;
    const onVisibilityChange = turnVisibility.change;
    const { placements, anchors } = turnPlacements(
      turns,
      conversation.id,
      items,
      messageIds,
      threadId,
    );
    const waitingItems = itemPlacements(items, turns, conversation.id);
    const cards = requestPlacements(requests.data ?? [], anchors, conversation.id);
    const agentOf = (item: AgentWorkItemView) => sessions.get(item.sessionId)?.userAgentId ?? "";
    const { openRequest, outputs, itemsByAgent, uncertainIds } = messageWorkLookups(
      turns,
      items,
      requests.data ?? [],
      agentOf,
    );
    const replyTurn = (messageId: string) =>
      outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;
    const pendingReply = (messageId: string) =>
      !!cards.get(messageId)?.length ||
      !!placements.get(messageId)?.some((turn) => turn.status === "needs_attention") ||
      (waitingItems.get(messageId) ?? []).some((item) => item.status === "uncertain");

    const notice = (threadId: string | null) => (
      <VisibleAttention attention={attentionVisibility}>
        {(attentionVisible) => noticeFor(threadId, attentionVisible)}
      </VisibleAttention>
    );
    const noticeFor = (threadId: string | null, attentionVisible: ReadonlySet<string>) => {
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
          // An assistant's entry carries its own look; an agent's comes from the catalog.
          avatar: ("avatar" in agent ? agent.avatar : undefined) ?? avatarOf(agent.id),
          tone: "attention",
          label: attentionNoticeLabel(entries),
          attentionIds: entries.map((entry) => entry.id),
        };
      });
      const lines = paneLines(threadId)
        .filter((line) => line.kind === "no_desktop")
        .map((line): ComposerNoticeLine => {
          const { agentId, name: agentName } = line.agent;
          const avatar = avatarOf(agentId);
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
        });
      return <ComposerNotice lines={lines} attention={attention} />;
    };

    return {
      // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
      work: (message) => {
        const placed = placements.get(message.id) ?? [];
        const requestCards = cards.get(message.id) ?? [];
        // Under the owner's message, only a message the owner must resend or discard shows.
        const waiting = (waitingItems.get(message.id) ?? []).filter(
          (item) => item.status === "uncertain",
        );
        const empty = [placed, requestCards, waiting].every((list) => !list.length);
        if (empty) return null;
        return (
          <>
            {waiting.map((item) => {
              const agentId = agentOf(item);
              const sameAgent = itemsByAgent.get(agentId) ?? [];
              const status = statusByAgent?.get(agentId);
              return (
                <div key={item.id} className="pr-4 pl-16">
                  <InboxReceipt
                    item={item}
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
                  uncertainItemIds={uncertainItemsForTurn(turn, uncertainIds)}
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
      pendingKey: [...new Set([...placements.keys(), ...waitingItems.keys(), ...cards.keys()])]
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
            ...(waitingItems.get(messageId) ?? []).flatMap((item) => {
              const agentId = agentOf(item);
              const status = statusByAgent?.get(agentId);
              return [
                item,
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
          ],
        };
      },
      notice,
    };
  }
  const value = narrowable(forMessages);
  const [store] = useState(() => createAgentWorkStore(value));
  useLayoutEffect(() => store.set(value), [store, value]);
  return (
    <AgentWorkHeaderContext.Provider value={header}>
      <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>
    </AgentWorkHeaderContext.Provider>
  );
}
