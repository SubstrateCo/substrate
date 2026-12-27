import type {
  AgentPresenceView,
  AgentRequestView,
  AgentStatusView,
} from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

import { AgentHeaderStatus } from "../agent-header-status";
import { QuotaLimit } from "../quota/quota-usage";
import { RequestCard } from "../requests/request-card";
import { InboxReceipt, TurnActions, TurnStatus } from "../turns/turn-work";
import { WorkspaceActivityContext } from "../workspace-activity-context";
import {
  AgentWorkContext,
  AgentWorkHeaderContext,
  type AgentWorkRenderer,
} from "./agent-work-context";
import { createAgentWorkStore } from "./agent-work-store";
import { ExecutionLimit } from "./execution-limit";
import type { HeaderAgentActivity } from "./header-activity";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import {
  assistantRequestPlacements,
  itemPlacements,
  turnPlacements,
} from "@/lib/agent-work/conversation/placement";
import { presenceStatus } from "@/lib/agent-work/conversation/presence";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import {
  agentHeaderStatus,
  interruptibleTurn,
  itemStatus,
  turnMood,
  turnTone,
} from "@/lib/agent-work/status";
import { workspacePresenceLocation } from "@/lib/agent-work/workspace-location";
import type { Conversation } from "@/lib/messaging/conversations";
import { agentStatusOptions, conversationWorkOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Hash, MessageCircle, MessagesSquare } from "lucide-react";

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

const presenceIcons = { thread: MessagesSquare, channel: Hash, conversation: MessageCircle };

/** Publishes only the read-only presence that the current conversation permits. */
function WorkspacePresence({
  presence,
  conversation,
}: {
  presence: readonly AgentPresenceView[] | undefined;
  conversation: Conversation;
}) {
  const publish = useContext(WorkspaceActivityContext);
  const { organizationId } = useWorkspaceScope();
  const members =
    useConversationMembers(organizationId, conversation, !!presence?.length) ??
    conversation.members;
  const now = useNow((presence ?? []).some((entry) => entry.status === "queued"));
  const agents = useMemo(
    () =>
      (presence ?? []).map((entry): HeaderAgentActivity => {
        const status = presenceStatus(entry, now);
        const location = workspacePresenceLocation(organizationId, conversation, entry);
        const Icon = presenceIcons[location.icon];
        const member = members.find((m) => m.actorId === entry.agent.actorId);
        const owner = members.find((m) => m.type === "human" && m.userId === member?.ownerUserId);
        const queued = entry.status === "queued";
        return {
          id: entry.agent.actorId,
          name: entry.agent.name,
          avatar: entry.agent.avatar,
          owner: owner?.userId
            ? { userId: owner.userId, name: owner.name, image: owner.image }
            : undefined,
          mood: status.mood,
          queued,
          queueLabel: queued ? status.label : undefined,
          status: status.label,
          runs: [
            {
              id: `${conversation.id}:${entry.threadId ?? "main"}:${queued ? "queued" : "active"}`,
              label: location.label,
              status: entry.status !== "running" ? status.label : undefined,
              location: (
                <Link
                  {...location.link}
                  title={location.label}
                  aria-label={`Open ${location.label}`}
                  className={
                    queued
                      ? "flex min-w-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      : "flex min-w-0 items-center gap-1 text-sm font-medium hover:underline"
                  }
                >
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{location.label.replace(/^#/, "")}</span>
                </Link>
              ),
            },
          ],
        };
      }),
    [presence, conversation, members, organizationId, now],
  );
  useEffect(() => {
    publish?.(agents);
    return () => publish?.([]);
  }, [publish, agents]);
  return null;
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
  const { data: catalog } = useQuery(agentCatalogQueryOptions(userId));
  const conversationsQuery = useQuery(conversationsQueryOptions(organizationId));
  const realtimeLive = useRealtimeLive(organizationId);
  const { data: work } = useQuery(conversationWorkOptions(userId, organizationId, conversation.id));
  // Deleted agents retain conversation turns and requests, but have no live status.
  const hasHarnessAgent = catalog?.agents.some((agent) => agent.kind === "harness") ?? false;
  const statusQuery = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: hasHarnessAgent,
  });
  const statusData = statusQuery.data;
  // Values the renderer captures come after the last hook, so the compiler can memoise them.
  const conversations = conversationsQuery.data ?? [];
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  const statuses = hasHarnessAgent ? statusData : undefined;
  const statusByAgent = new Map<string, AgentStatusView>();
  for (const status of statuses ?? [])
    if (!statusByAgent.has(status.userAgentId)) statusByAgent.set(status.userAgentId, status);
  const turns = work?.turns ?? [];
  const requests = work?.requests ?? [];
  const items = work?.items ?? [];
  const receipts = itemPlacements(items, turns, conversation.id);
  const interruptible = new Set(turns.filter(interruptibleTurn).map((turn) => turn.sessionId));
  const sessions = new Map(work?.sessions.map((session) => [session.id, session.userAgentId]));
  const receiptAgent = (sessionId: string) => statusByAgent.get(sessions.get(sessionId) ?? "");
  const channel = conversation.kind === "channel";
  const limits = Map.groupBy(work?.executionLimits ?? [], (entry) => entry.anchorMessageId);
  const openRequests = new Map<string, AgentRequestView>();
  const cards = assistantRequestPlacements(requests, conversation.id);
  for (const request of requests)
    if (request.turnId && isOpenRequest(request) && !openRequests.has(request.turnId))
      openRequests.set(request.turnId, request);
  const openRequest = (turnId: string) => openRequests.get(turnId);
  const outputs = new Set(
    turns.flatMap((turn) =>
      turn.outputs.flatMap((entry) => (entry.kind === "message" ? [entry.id] : [])),
    ),
  );

  const header = (threadId: string | null) => {
    const dmAgent = conversation.kind === "agent_dm" && threadId === null ? members[0] : undefined;
    if (!dmAgent) return null;
    const agent = catalog?.agents.find((entry) => entry.id === dmAgent.agentId);
    if (agent?.kind === "external") return null;
    const dmHeader = agentHeaderStatus(
      statusByAgent.get(dmAgent.agentId),
      conversation.id,
      agent?.enabled,
    );
    // Working agents already appear in the workspace's top bar.
    if (dmHeader?.tone === "working" && !dmHeader.elsewhereConversationId) return null;
    return dmHeader ? (
      <AgentHeaderStatus
        status={dmHeader}
        conversations={conversations}
        agentId={dmAgent.agentId}
        quota={statusByAgent.get(dmAgent.agentId)?.quota}
      />
    ) : null;
  };
  function forMessages(
    messageIds?: ReadonlySet<string>,
    threadId?: string | null,
  ): MessageRenderer {
    const { placements } = turnPlacements(turns, conversation.id, items, messageIds, threadId);
    const replyTurn = (messageId: string) =>
      outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;

    return {
      work: (message) => [
        ...(receipts.get(message.id) ?? []).flatMap((item) => {
          const agent = receiptAgent(item.sessionId);
          const context = {
            agentName: agent?.agent.name ?? "the agent",
            device: agent?.device,
            ahead: 0,
            busy: false,
            canInterrupt: interruptible.has(item.sessionId),
          };
          const receiptStatus = itemStatus(item, context);
          if (
            receiptStatus.label.startsWith("Queued") ||
            (channel &&
              item.status !== "uncertain" &&
              !(
                item.status === "pending" &&
                (context.device === null || context.device?.online === false)
              ))
          )
            return [];
          return [
            <div key={item.id} className="min-w-0 px-4 py-1 sm:pl-16">
              <InboxReceipt item={item} context={context} />
            </div>,
          ];
        }),
        ...(cards.get(message.id) ?? []).map((request) => (
          <div key={request.id} className="min-w-0 px-4 py-1 sm:pl-16">
            <RequestCard request={request} />
          </div>
        )),
        ...(limits.get(message.id) ?? []).map((warning, index) => (
          <ExecutionLimit
            key={warning.owner?.itemId ?? `${warning.name}:${index}`}
            warning={{ name: warning.name }}
          />
        )),
        ...(placements.get(message.id) ?? []).flatMap((turn) =>
          turn.quotaFailure && (turn.status === "needs_attention" || turn.status === "failed")
            ? [
                <div key={turn.id} className="min-w-0 px-4 py-1 sm:pl-16">
                  <QuotaLimit agentId={turn.userAgentId} failure={turn.quotaFailure} />
                </div>,
              ]
            : [],
        ),
      ],
      status: (messageId) =>
        placements
          .get(messageId)
          ?.filter(
            (turn) =>
              !isWorkingTurn(turn, openRequest(turn.id)) &&
              (!channel ||
                turn.status === "failed" ||
                turn.status === "needs_attention" ||
                (turn.status === "completed" && replyTurn(messageId) === turn)),
          )
          .map((turn) =>
            channel && turn.status === "completed" ? (
              <TurnActions
                key={turn.id}
                userId={userId}
                organizationId={organizationId}
                turn={turn}
                onTranscript={onTranscript}
                size="icon-xs"
              />
            ) : (
              <TurnStatus
                key={turn.id}
                turn={turn}
                openRequest={openRequest(turn.id)}
                onTranscript={onTranscript}
              />
            ),
          ),
      pendingKey: [...limits.keys(), ...cards.keys(), ...receipts.keys()].sort().join("\n"),
      view: (messageId) => {
        const placed = placements.get(messageId) ?? [];
        const turn = replyTurn(messageId);
        return {
          mood: !channel && turn ? turnMood(turn, openRequest(turn.id)) : null,
          badge: !channel && turn ? turnTone(turn, openRequest(turn.id)) : null,
          status: [
            organizationId,
            onTranscript,
            ...placed.flatMap((entry) => [entry, openRequest(entry.id)]),
          ],
          work: [
            organizationId,
            ...(receipts.get(messageId) ?? []).flatMap((item) => {
              const agent = receiptAgent(item.sessionId);
              return [item, agent?.agent.name, agent?.device, interruptible.has(item.sessionId)];
            }),
            ...(cards.get(messageId) ?? []),
            ...(limits.get(messageId) ?? []),
            ...placed,
          ],
        };
      },
    };
  }
  const value = narrowable(forMessages);
  const [store] = useState(() => createAgentWorkStore(value));
  useLayoutEffect(() => store.set(value), [store, value]);
  return (
    <AgentWorkHeaderContext.Provider value={header}>
      <WorkspacePresence presence={work?.presence} conversation={conversation} />
      <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>
    </AgentWorkHeaderContext.Provider>
  );
}
