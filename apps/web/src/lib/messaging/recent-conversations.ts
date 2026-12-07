import type { Conversation } from "./conversations";

const recentLimit = 5;

/** Keep IDs only. Names and access always come from the current workspace query. */
export function visitConversation(visitedIds: readonly string[], conversationId: string) {
  return [conversationId, ...visitedIds.filter((id) => id !== conversationId)].slice(0, 50);
}

/** Every visited, accessible, joined conversation, last opened first. */
export function recentConversations<C extends Pick<Conversation, "id" | "kind" | "joined">>(
  conversations: readonly C[],
  visitedIds: readonly string[],
) {
  const accessible = new Map(
    conversations.flatMap((conversation) =>
      conversation.joined && conversation.kind !== "discussion"
        ? [[conversation.id, conversation] as const]
        : [],
    ),
  );
  return visitedIds.flatMap((id) => {
    const conversation = accessible.get(id);
    return conversation ? [conversation] : [];
  });
}

/**
 * The recent conversations that the sections below do not show: those in a collapsed section,
 * except the selected one, which a collapsed section still shows. The cap applies after this
 * filter, so collapsing a section never shortens the list below what qualifies.
 */
export function recentOutOfView<C extends { id: string }>(
  recent: readonly C[],
  groups: readonly { key: string; items: readonly { id: string }[] }[],
  collapsed: Readonly<Record<string, boolean | undefined>>,
  selectedId?: string,
) {
  const hidden = new Set(
    groups.flatMap((group) =>
      collapsed[group.key] ? group.items.map((conversation) => conversation.id) : [],
    ),
  );
  return recent
    .filter((conversation) => hidden.has(conversation.id) && conversation.id !== selectedId)
    .slice(0, recentLimit);
}
