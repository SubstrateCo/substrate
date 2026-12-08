import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import { isDirectConversation } from "@substrate/contracts/messaging/input";
import { compareSidebarOrder } from "@substrate/contracts/messaging/sidebar";

import type { Conversation, ConversationMember } from "../types";

type Named = Pick<Conversation, "name" | "kind"> & { subject?: Conversation["subject"] };

export function conversationLabel(conversation: Named & { private: boolean }): string {
  const name = conversationName(conversation);
  return conversation.kind === "channel" && !conversation.private ? `#${name}` : name;
}

export type UnreadRow = { conversationId: string; unreadCount: number; mentionCount: number };
export type SidebarConversation = Conversation & { unreadCount: number; mentionCount: number };

export function sidebarSections(
  conversations: readonly Conversation[],
  unread: readonly UnreadRow[] = [],
) {
  const rows: SidebarConversation[] = conversations.flatMap((conversation) => {
    if (!conversation.joined || conversation.kind === "discussion") return [];
    const counts = unread.find((row) => row.conversationId === conversation.id);
    return [
      {
        ...conversation,
        unreadCount: counts?.unreadCount ?? 0,
        mentionCount: counts?.mentionCount ?? 0,
      },
    ];
  });
  // The person's own order of the built-in sections. Mobile has no custom sections, and a key
  // from one does not compare with built-in keys, so a filed conversation sorts as unordered.
  const builtInOrder = (row: SidebarConversation) => ({
    id: row.id,
    sidebarSortKey: row.sidebarSectionId ? null : row.sidebarSortKey,
  });
  rows.sort((a, b) => compareSidebarOrder(builtInOrder(a), builtInOrder(b)));
  return {
    channels: rows.filter((row) => row.kind === "channel" && !row.partner),
    partner: rows.filter((row) => row.kind === "channel" && row.partner),
    direct: rows.filter((row) => row.kind !== "channel"),
  };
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

/** `provider` is set for an external assistant; its look is changed in its own settings. */
export type AgentOption = {
  agentId: string;
  name: string;
  actorId?: string;
  provider: ExternalProvider | null;
};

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
    return [{ agentId: agent.id, name: agent.name, actorId: member?.actorId, provider: null }];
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
              provider: member.provider ?? null,
            },
          ],
    ),
  ];
}
