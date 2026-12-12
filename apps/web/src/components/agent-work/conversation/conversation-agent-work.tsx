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
import { ComposerNotice } from "./composer-notice";
import {
  createPaneVisibility,
  type PaneVisibility,
  type TurnVisibilityChange,
} from "./turn-visibility";
import { WorkspacePresence } from "./workspace-presence";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useVisibilityReport } from "@/hooks/use-visibility-report";
import { noticeLines } from "@/lib/agent-work/conversation/composer-notice";
import { conversationAgents } from "@/lib/agent-work/conversation/conversation-agents";
import {
  itemPlacements,
  requestPlacements,
  turnWorkThread,
  turnPlacements,
} from "@/lib/agent-work/conversation/placement";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { agentHeaderStatus, queueAhead, turnMood, turnTone } from "@/lib/agent-work/status";
import type { Conversation } from "@/lib/messaging/conversations";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  conversationWorkOptions,
} from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";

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
  const realtimeLive = useRealtimeLive(organizationId);
  const work = useQuery(conversationWorkOptions(userId, organizationId, conversation.id));
  const requests = useQuery(conversationRequestsOptions(userId, organizationId, conversation.id));
  // Deleted agents retain conversation turns and requests, but have no live status.
  const statusQuery = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: !!catalog?.agents.length,
  });
  const statusData = statusQuery.data;
  // Values the renderer captures come after the last hook, so the compiler can memoise them.
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  const statuses = catalog?.agents.length ? statusData : undefined;
  const statusByAgent = new Map<string, AgentStatusView>();
  for (const status of statuses ?? [])
    if (!statusByAgent.has(status.userAgentId)) statusByAgent.set(status.userAgentId, status);
  const turns = work.data?.turns ?? [];
  const sessions = new Map((work.data?.sessions ?? []).map((session) => [session.id, session]));
  const items = work.data?.items ?? [];
  const waitingItems = itemPlacements(items, turns, conversation.id);
  const agentOf = (item: AgentWorkItemView) => sessions.get(item.sessionId)?.userAgentId ?? "";
  const itemsByAgent = Map.groupBy(items, agentOf);
  const uncertainIds = items.filter((item) => item.status === "uncertain").map((item) => item.id);
  const openRequests = new Map<string, AgentRequestView>();
  for (const request of requests.data ?? [])
    if (isOpenRequest(request) && !openRequests.has(request.turnId))
      openRequests.set(request.turnId, request);
  const openRequest = (turnId: string) => openRequests.get(turnId);
  const outputs = new Set(
    turns.flatMap((turn) =>
      turn.outputs.flatMap((entry) => (entry.kind === "message" ? [entry.id] : [])),
    ),
  );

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
  const header = (threadId: string | null) => {
    const dmAgent = conversation.kind === "agent_dm" && threadId === null ? members[0] : undefined;
    const dmStatus = dmAgent && statusByAgent.get(dmAgent.agentId);
    const dmHeader = dmStatus && agentHeaderStatus(dmStatus, conversation.id);
    // Working agents already appear in the workspace's top bar.
    if (dmHeader?.tone === "working" && !dmHeader.elsewhereConversationId) return null;
    return dmHeader ? <AgentHeaderStatus status={dmHeader} conversations={conversations} /> : null;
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
    const cards = requestPlacements(requests.data ?? [], anchors, conversation.id);
    const replyTurn = (messageId: string) =>
      outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;
    const pendingReply = (messageId: string) =>
      !!cards.get(messageId)?.length ||
      !!placements.get(messageId)?.some((turn) => turn.status === "needs_attention") ||
      (waitingItems.get(messageId) ?? []).some((item) => item.status === "uncertain");

    const notice = (threadId: string | null) => (
      <ComposerNotice
        conversationId={conversation.id}
        threadId={threadId}
        visibility={attentionVisibility}
        avatarOf={avatarOf}
        offline={paneLines(threadId).filter((line) => line.kind === "no_desktop")}
      />
    );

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
        const needsMention = work.data?.needsMentionMessageIds?.includes(message.id);
        if (empty && !needsMention) return null;
        return (
          <>
            {needsMention && (
              <p className="px-4 text-sm text-muted-foreground sm:pl-16">
                No agent was selected. Reply with an @mention to choose one.
              </p>
            )}
            {waiting.map((item) => {
              const agentId = agentOf(item);
              const sameAgent = itemsByAgent.get(agentId) ?? [];
              const status = statusByAgent.get(agentId);
              return (
                <div key={item.id} className="px-4 sm:pl-16">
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
              <div key={request.id} className="min-w-0 px-4 sm:pl-16">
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
          ?.filter((turn) => !isWorkingTurn(turn, openRequest(turn.id)))
          .map((turn) => (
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
              const status = statusByAgent.get(agentId);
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
      <WorkspacePresence presence={work.data?.presence} members={conversation.members} />
      <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>
    </AgentWorkHeaderContext.Provider>
  );
}
