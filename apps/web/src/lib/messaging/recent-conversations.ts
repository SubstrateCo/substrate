import type { Conversation } from "./conversations";

const recentLimit = 5;

/** Keep IDs only. Names and access always come from the current workspace query. */
export function visitConversation(visitedIds: readonly string[], conversationId: string) {
  return [conversationId, ...visitedIds.filter((id) => id !== conversationId)].slice(0, 50);
}

/** The five latest visited, accessible, joined conversations, last opened first. */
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
  return visitedIds
    .flatMap((id) => {
      const conversation = accessible.get(id);
      return conversation ? [conversation] : [];
    })
    .slice(0, recentLimit);
}
