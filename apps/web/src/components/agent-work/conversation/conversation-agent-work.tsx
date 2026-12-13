import type { AgentRequestView, AgentStatusView } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import { useLayoutEffect, useState, type ReactNode } from "react";

import { AgentHeaderStatus } from "../agent-header-status";
import { TurnStatus } from "../turns/turn-work";
import { WorkIndicator } from "../work-ui";
import {
  AgentWorkContext,
  AgentWorkHeaderContext,
  type AgentWorkRenderer,
} from "./agent-work-context";
import { createAgentWorkStore } from "./agent-work-store";
import { ExecutionLimit } from "./execution-limit";
import { RecipientClarification } from "./recipient-clarification";
import { WorkspacePresence } from "./workspace-presence";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { turnPlacements } from "@/lib/agent-work/conversation/placement";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { agentHeaderStatus, turnMood, turnTone } from "@/lib/agent-work/status";
import type { Conversation } from "@/lib/messaging/conversations";
import {
  agentStatusOptions,
  conversationRequestsOptions,
  conversationWorkOptions,
} from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { MessageCircleWarning } from "lucide-react";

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
  const items = work.data?.items ?? [];
  const limits = Map.groupBy(work.data?.executionLimits ?? [], (entry) => entry.anchorMessageId);
  const prompts = new Set(work.data?.needsMentionMessageIds);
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

  const header = (threadId: string | null) => {
    const dmAgent = conversation.kind === "agent_dm" && threadId === null ? members[0] : undefined;
    if (!dmAgent) return null;
    const agent = catalog?.agents.find((entry) => entry.id === dmAgent.agentId);
    const dmHeader = agentHeaderStatus(
      statusByAgent.get(dmAgent.agentId),
      conversation.id,
      agent?.enabled,
    );
    // Working agents already appear in the workspace's top bar.
    if (dmHeader?.tone === "working" && !dmHeader.elsewhereConversationId) return null;
    return dmHeader ? <AgentHeaderStatus status={dmHeader} conversations={conversations} /> : null;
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
        prompts.has(message.id) &&
          (message.fromAgent ? (
            <InlineNotice key={message.id} icon={MessageCircleWarning} tone="warning">
              No agent accepted this handoff. Check that the recipient is following this thread.
            </InlineNotice>
          ) : (
            <RecipientClarification
              key={message.id}
              conversation={conversation}
              messageId={message.id}
            />
          )),
        ...(limits.get(message.id) ?? []).map((warning, index) => (
          <ExecutionLimit
            key={warning.owner?.itemId ?? `${warning.name}:${index}`}
            warning={{ name: warning.name }}
          />
        )),
      ],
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
            />
          )),
      // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
      badge: (messageId) => {
        const turn = replyTurn(messageId);
        if (!turn) return null;
        return <WorkIndicator tone={turnTone(turn, openRequest(turn.id))} />;
      },
      pendingKey: [...limits.keys(), ...prompts].sort().join("\n"),
      // Every value that `work`, `status`, `badge` and `mood` read for the message, so a message
      // whose values did not change keeps its slots as they are.
      view: (messageId) => {
        const placed = placements.get(messageId) ?? [];
        const turn = replyTurn(messageId);
        return {
          mood: turn ? turnMood(turn, openRequest(turn.id)) : null,
          badge: turn ? turnTone(turn, openRequest(turn.id)) : null,
          status: [
            organizationId,
            onTranscript,
            ...placed.flatMap((entry) => [entry, openRequest(entry.id)]),
          ],
          work: [
            organizationId,
            prompts.has(messageId) ? conversation : null,
            ...(limits.get(messageId) ?? []),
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
      <WorkspacePresence presence={work.data?.presence} members={conversation.members} />
      <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>
    </AgentWorkHeaderContext.Provider>
  );
}
