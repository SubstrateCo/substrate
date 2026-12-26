import {
  hiddenConversation,
  type AgentPresenceView,
  type AgentWorkSessionView,
  type AgentWorkTurnView,
} from "@substrate/contracts/agent-work";

import { turnWorkLink } from "./links";
import { workSubject } from "./work-console";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";

export type WorkspaceTurnLocation = {
  label: string;
  shortLabel?: string;
  icon: "channel" | "thread" | "conversation" | "hidden" | "work";
  link?: ReturnType<typeof turnWorkLink>;
};

export function workspacePresenceLocation(
  organizationId: string,
  conversation: Pick<Conversation, "id" | "name" | "kind" | "private"> &
    Partial<Pick<Conversation, "subject">>,
  presence: Pick<AgentPresenceView, "anchorMessageId" | "threadId">,
) {
  const label = conversationTextLabel(conversation);
  let icon: "channel" | "thread" | "conversation" =
    conversation.kind === "channel" ? "channel" : "conversation";
  if (presence.threadId) icon = "thread";
  return {
    label: `${label}${presence.threadId ? " › Thread" : ""}`,
    icon,
    link: messageLink(
      organizationId,
      conversation.id,
      presence.anchorMessageId ?? presence.threadId ?? undefined,
    ),
  } satisfies WorkspaceTurnLocation;
}

/** Resolve the label from the navigation target, which can move when a turn posts a reply. */
export function workspaceTurnLocation(
  organizationId: string,
  turn: AgentWorkTurnView,
  session: AgentWorkSessionView | undefined,
  conversations: readonly Pick<Conversation, "id" | "name" | "kind" | "private" | "subject">[],
  subjects: Record<string, string>,
): WorkspaceTurnLocation {
  if (!turn.placeVisible || session?.placeVisible === false)
    return { label: hiddenConversation, icon: "hidden" };
  const link = turnWorkLink(organizationId, turn, session);
  if (!link) {
    return {
      label: workSubject(subjects[turn.id], session),
      icon: "work",
    };
  }
  const { conversationId, messageId } = link.search;
  const conversation = conversations.find((entry) => entry.id === conversationId);
  if (!conversation) return { label: hiddenConversation, icon: "hidden" };
  const output = turn.outputs.find((entry) => entry.kind === "message" && entry.id === messageId);
  const source = turn.sourceMessages.find((entry) => entry.messageId === messageId);
  const matchedMessage = messageId && turn.matchedMessages?.at(-1)?.messageId === messageId;
  if (!output && !source && matchedMessage) {
    const preview = subjects[messageId];
    const name = conversationTextLabel(conversation);
    return {
      label: preview ? `${name} › ${workSubject(preview)}` : name,
      icon: conversation.kind === "channel" ? "channel" : "conversation",
      link,
    };
  }
  const place = session?.placeVisible && (session.destination ?? session.origin);
  let threadId: string | null = null;
  if (output?.kind === "message") threadId = output.threadId;
  else if (source) threadId = source.threadId;
  else if (place && place.conversationId === conversationId) threadId = place.threadId;
  const subject = threadId && subjects[threadId];
  let icon: WorkspaceTurnLocation["icon"] = "conversation";
  if (threadId) icon = "thread";
  else if (conversation.kind === "channel") icon = "channel";
  let shortLabel = conversationTextLabel(conversation).replace(/^#/, "");
  if (threadId)
    shortLabel = subject
      ? workSubject(subject)
      : `Thread in ${conversationTextLabel(conversation)}`;
  return {
    label: `${conversationTextLabel(conversation)}${threadId ? ` › ${subject ? workSubject(subject) : "Thread"}` : ""}`,
    shortLabel,
    icon,
    link,
  };
}
