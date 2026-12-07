import { conversationName } from "@substrate/contracts/messaging/conversations";
import { isDirectConversation } from "@substrate/contracts/messaging/input";
import type { UnreadRow } from "@substrate/contracts/messaging/read-state";
import { shownInSidebar } from "@substrate/contracts/messaging/sidebar-rows";

import type { Conversation, ConversationMember } from "../types";

type Named = Pick<Conversation, "name" | "kind"> & { subject?: Conversation["subject"] };

export function conversationLabel(conversation: Named & { private: boolean }): string {
  const name = conversationName(conversation);
  return conversation.kind === "channel" && !conversation.private ? `#${name}` : name;
}

export type SidebarConversation = Conversation & {
  unreadCount: number;
  mentionCount: number;
  badgeCount: number;
};

/**
 * The conversations the Messages list shows, with their unread counts: joined, not a record's
 * discussion, and not hidden by the person unless it has unread messages or is open.
 */
export function sidebarConversations(
  conversations: readonly Conversation[],
  unread: readonly UnreadRow[] = [],
  selectedId?: string,
): SidebarConversation[] {
  const counts = new Map(unread.map((row) => [row.conversationId, row]));
  return conversations.flatMap((conversation) => {
    if (!conversation.joined || conversation.kind === "discussion") return [];
    const row = counts.get(conversation.id);
    const counted = {
      ...conversation,
      unreadCount: row?.unreadCount ?? 0,
      mentionCount: row?.mentionCount ?? 0,
      badgeCount: row?.badgeCount ?? 0,
    };
    return shownInSidebar(counted, selectedId) ? [counted] : [];
  });
}
export function browsableChannels(conversations: readonly Conversation[]) {
  return conversations.filter(
    (conversation) => conversation.kind === "channel" && !conversation.joined,
  );
}

export function directPartner(conversation: Conversation, viewerId: string) {
  if (!isDirectConversation(conversation.kind)) return undefined;
  const others = conversation.members.filter((member) => member.userId !== viewerId);
  return others.length === 1 ? others[0] : undefined;
}

export function leaveConsequence(conversation: Conversation) {
  return conversation.kind === "channel" && !conversation.private
    ? "It leaves your sidebar and you stop getting reply alerts. Mentions still reach you. You can still open it from links and search, and posting rejoins it."
    : "You lose access to its messages. A member who can manage it must add you back.";
}

export type AgentOption = { agentId: string; name: string; actorId?: string };

export function conversationAgentOptions(
  agents: readonly { id: string; name: string; enabled: boolean }[],
  members: readonly ConversationMember[],
): AgentOption[] {
  const own = members.filter((member) => member.type === "agent" && member.agentId);
  const matched = new Set<string>();
  const options = agents.flatMap((agent): AgentOption[] => {
    if (!agent.enabled) return [];
    const member = own.find((entry) => entry.agentId === agent.id);
    if (member) matched.add(member.actorId);
    return [{ agentId: agent.id, name: agent.name, actorId: member?.actorId }];
  });
  return [
    ...options,
    ...own.flatMap((member): AgentOption[] =>
      matched.has(member.actorId)
        ? []
        : [
            {
              agentId: member.agentId ?? member.actorId,
              name: member.name,
              actorId: member.actorId,
            },
          ],
    ),
  ];
}
