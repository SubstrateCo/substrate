import type { AgentRequestView } from "@substrate/contracts/agent-work";
import { attentionEntries } from "@substrate/contracts/agent-work/presentation/attention/inbox";
import {
  attentionNoticeLabel,
  attentionNotices,
} from "@substrate/contracts/agent-work/presentation/attention/notices";
import {
  noticeLines,
  noticeThread,
} from "@substrate/contracts/agent-work/presentation/conversation/composer-notice";
import { conversationAgents } from "@substrate/contracts/agent-work/presentation/conversation/conversation-agents";
import { conversationMessageWork } from "@substrate/contracts/agent-work/presentation/conversation/message-work";
import { createAgentWorkStore } from "@substrate/contracts/agent-work/presentation/conversation/message-work-store";
import {
  presenceStatus,
  presenceThread,
} from "@substrate/contracts/agent-work/presentation/conversation/presence";
import { proposalSourceLink } from "@substrate/contracts/agent-work/presentation/links";
import {
  agentStatus,
  noDesktopLabel,
  turnMood,
  turnTone,
  waits,
} from "@substrate/contracts/agent-work/presentation/status";

import { useQuery } from "@tanstack/react-query";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AgentWorkEnvProvider } from "../env";
import { RequestCard } from "../requests/request-card";
import { InboxReceipt } from "../turns/inbox-receipt";
import { PresenceReply } from "../turns/pending-reply";
import { TurnStatus } from "../turns/turn-status";
import { TurnWork } from "../turns/turn-work";
import { WorkIndicator } from "../work-ui";
import { ComposerNotice, type ComposerNoticeLine, TurnNoticeLabel } from "./composer-notice";
import {
  ConversationWorkContext,
  VisibleMessagesContext,
  type ConversationWorkRenderer,
} from "./context";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { workLinks, type WorkLink } from "@/features/agent-work/links";
import { conversationWorkOptions } from "@/features/agent-work/queries";
import { agentsHref, useAgentWorkEnv } from "@/features/agent-work/use-agent-work-env";
import { useNeedsYou } from "@/features/agent-work/use-needs-you";
import { useAgentCatalog } from "@/features/agents/queries";
import type { Conversation } from "@/features/messaging/types";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";
import { CornerUpLeft } from "lucide-react-native";

/** Under a message, in line with its body: avatar column, gap, then the body. */
const bodyInset = "pl-[60px] pr-4";

function ApprovedBacklink({
  request,
  onOpen,
}: {
  request: AgentRequestView;
  onOpen: (link: WorkLink) => void;
}) {
  const link = proposalSourceLink(workLinks, request);
  return (
    <View className={`${bodyInset} mt-1 flex-row flex-wrap items-center gap-1.5`}>
      <Icon as={CornerUpLeft} className="size-3.5 text-muted-foreground" />
      <Text className="text-xs text-muted-foreground">You approved this</Text>
      {link?.label ? (
        <Pressable
          role="link"
          pressScale={false}
          hitSlop={6}
          onPress={() => onOpen(link.link)}
          className="min-w-0 shrink"
        >
          <Text className="text-xs font-medium text-primary" numberOfLines={1}>
            from {link.label}
          </Text>
        </Pressable>
      ) : (
        <Text className="text-xs text-muted-foreground">from a conversation you can’t open</Text>
      )}
    </View>
  );
}

/**
 * The owner's agent work in one conversation pane, and every reader's read-only presence of
 * agents working there. It places work under its messages; mount the slots from `./slots` in the
 * timeline and the notice above the composer.
 *
 * - `threadId`: the pane's thread, or null for the conversation's top level.
 * - `messageIds`: the messages the timeline has loaded. Work anchors to the newest of them.
 * - `visibleMessageIds`: the messages on screen now. The notice lists work whose message is off
 *   screen, and decisions whose card is not in view.
 * - `onShowMessage`: scrolls the timeline to a message, for the notice's Show.
 */
export function ConversationAgentWork({
  conversation,
  threadId,
  messageIds,
  visibleMessageIds,
  onShowMessage,
  children,
}: {
  conversation: Conversation;
  threadId: string | null;
  messageIds: ReadonlySet<string>;
  visibleMessageIds: ReadonlySet<string>;
  onShowMessage?: (messageId: string) => void;
  children: ReactNode;
}) {
  const env = useAgentWorkEnv();
  const { scope } = env;
  const catalog = useAgentCatalog(scope);
  const owner = !!catalog.data?.agents.length;
  const needs = useNeedsYou(scope, { statusEnabled: owner });
  const work = useQuery(conversationWorkOptions(scope, conversation.id));
  const members = conversation.members.flatMap((member) =>
    member.type === "agent" && member.agentId
      ? [{ agentId: member.agentId, name: member.name }]
      : [],
  );
  // Deleted agents keep their turns and requests here, but have no live status.
  const statuses = owner ? needs.statuses.data : undefined;
  const turns = work.data?.turns ?? [];
  const requests = work.data?.requests ?? [];
  const agents = conversationAgents({
    conversationId: conversation.id,
    members,
    turns,
    requests,
    statuses: statuses ?? [],
  });
  const name = (agentId: string) =>
    agents.find((agent) => agent.agentId === agentId)?.name ?? "Agent";
  const avatarOf = (agentId: string) =>
    catalog.data?.agents.find((agent) => agent.id === agentId)?.avatar ?? null;
  const onTranscript = (turnId: string) =>
    router.push(asHref(agentsHref.transcript("any", turnId, conversation.id)));
  const model = conversationMessageWork({
    conversationId: conversation.id,
    turns,
    items: work.data?.items ?? [],
    requests,
    sessions: work.data?.sessions ?? [],
    // Agents working here whose work is not in this reader's owner views: every reader gets them.
    presence: work.data?.presence ?? [],
    statuses,
    name,
    messageIds,
    threadId,
  });
  const { placements, anchors, openRequest } = model;

  const notice = (visible: ReadonlySet<string>) => {
    // Work and decisions whose message is on screen show there; the notice lists the rest.
    const attentionVisible = new Set<string>();
    for (const [messageId, list] of model.cards)
      if (visible.has(messageId))
        for (const request of list) attentionVisible.add(`request:${request.id}`);
    for (const [messageId, list] of placements)
      if (visible.has(messageId))
        for (const turn of list)
          if (turn.status === "needs_attention") attentionVisible.add(`turn:${turn.id}`);
    const attention = attentionNotices(
      attentionEntries(needs.needsYou.data, needs.agents).filter((entry) => {
        if (threadId === null) return true;
        if (entry.kind !== "request" || entry.request.place.access !== "visible") return false;
        return (
          entry.request.place.conversationId === conversation.id &&
          entry.request.place.threadId === threadId
        );
      }),
      attentionVisible,
    ).map(({ agent, entries }): ComposerNoticeLine => ({
      key: agent.id,
      agentId: agent.id,
      agentName: agent.name,
      avatar: avatarOf(agent.id),
      tone: "attention",
      label: attentionNoticeLabel(entries),
      attentionIds: entries.map((entry) => entry.id),
    }));
    const lines = noticeLines({
      conversationId: conversation.id,
      threadId,
      agents,
      turns,
      threadOf: (turn) =>
        noticeThread(
          model.sessions.get(turn.sessionId)?.origin?.threadId ?? null,
          anchors.get(turn.id),
        ),
      statuses: model.statusByAgent,
    })
      .filter((line) => {
        if (line.kind !== "turn") return true;
        const anchor = anchors.get(line.turn.id);
        const offscreen = !anchor || !visible.has(anchor);
        return offscreen && line.turn.status !== "needs_attention" && !openRequest(line.turn.id);
      })
      .map((line): ComposerNoticeLine => {
        const { agentId, name: agentName } = line.agent;
        const avatar = avatarOf(agentId);
        if (line.kind === "turn") {
          const request = openRequest(line.turn.id);
          const anchor = anchors.get(line.turn.id);
          return {
            key: agentId,
            agentId,
            agentName,
            avatar,
            tone: turnTone(line.turn, request),
            mood: turnMood(line.turn, request),
            label: <TurnNoticeLabel turn={line.turn} openRequest={request} />,
            status: (
              <TurnStatus turn={line.turn} openRequest={request} onTranscript={onTranscript} />
            ),
            show: anchor && onShowMessage ? () => onShowMessage(anchor) : undefined,
          };
        }
        if (line.kind === "no_desktop")
          return {
            key: agentId,
            agentId,
            agentName,
            avatar,
            tone: "idle",
            label: noDesktopLabel,
            link: {
              label: "Choose a desktop",
              onPress: () => env.openAgentSettings(agentId, "running"),
            },
          };
        const status = agentStatus(line.status);
        return {
          key: agentId,
          agentId,
          agentName,
          avatar,
          ...status,
          mood: status.tone === "working" ? "working" : null,
        };
      });
    // Other people's agents whose anchor this pane does not list.
    const present = model.presenceElsewhere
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

  const renderer: ConversationWorkRenderer = {
    // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
    work: (message) => {
      const placed = placements.get(message.id) ?? [];
      const requestCards = model.cards.get(message.id) ?? [];
      const waiting = model.waitingItems.get(message.id) ?? [];
      const created = model.backlinks.get(message.id) ?? [];
      const present = model.presenceAt.get(message.id) ?? [];
      if ([placed, requestCards, waiting, created, present].every((list) => !list.length))
        return null;
      return (
        <>
          {created.map((request) => (
            <ApprovedBacklink key={`b${request.id}`} request={request} onOpen={env.openLink} />
          ))}
          {waiting.map((item) => {
            const asReply = model.queuedReplies.has(item.id);
            if (waits(item) && !asReply) return null;
            const { agentId, context } = model.itemContext(item);
            return (
              <View key={item.id} className={asReply ? undefined : bodyInset}>
                <InboxReceipt item={item} agentId={agentId} asReply={asReply} context={context} />
              </View>
            );
          })}
          {placed.map((turn) => (
            <TurnWork
              key={turn.id}
              turn={turn}
              agentName={name(turn.userAgentId)}
              underReply={message.fromAgent}
              openRequest={openRequest(turn.id)}
              uncertainItemIds={model.uncertainItems(turn)}
              onTranscript={onTranscript}
            />
          ))}
          {present.map((entry) => (
            <PresenceReply key={`p${entry.agent.actorId}`} presence={entry} />
          ))}
          {requestCards.map((request) => (
            <View key={request.id} className={bodyInset}>
              <RequestCard request={request} />
            </View>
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
          />
        )),
    // oxlint-disable-next-line react/no-unstable-nested-components -- The slot calls this render callback directly; React never mounts it as a component.
    badge: (messageId) => {
      const turn = model.replyTurn(messageId);
      return turn ? <WorkIndicator tone={turnTone(turn, openRequest(turn.id))} /> : null;
    },
    mood: (messageId) => model.view(messageId).mood,
    pendingReply: model.pendingReply,
    pendingKey: model.pendingKey,
    view: (messageId) => model.view(messageId),
    notice,
  };
  const [store] = useState(() => createAgentWorkStore(renderer));
  useLayoutEffect(() => store.set(renderer));
  return (
    <AgentWorkEnvProvider value={env}>
      <ConversationWorkContext.Provider value={store}>
        <VisibleMessagesContext.Provider value={visibleMessageIds}>
          {children}
        </VisibleMessagesContext.Provider>
      </ConversationWorkContext.Provider>
    </AgentWorkEnvProvider>
  );
}
