import type { Conversation } from "@/lib/messaging/conversations";

type UnreadRow = {
  conversationId: string;
  unreadCount: number;
  mentionCount: number;
  badgeCount: number;
};

type Counted = Conversation & { unreadCount: number; mentionCount: number; badgeCount: number };

const counted = new WeakMap<Conversation, Counted>();

/**
 * The conversations with their unread counts. A conversation whose record and counts did not
 * change keeps its object, so a sidebar row skips rendering when another conversation changes.
 */
export function withUnreadCounts(
  conversations: readonly Conversation[],
  unread: readonly UnreadRow[] | undefined,
): Counted[] {
  const rows = new Map(unread?.map((row) => [row.conversationId, row]));
  return conversations.map((conversation) => {
    const row = rows.get(conversation.id);
    const unreadCount = row?.unreadCount ?? 0;
    const mentionCount = row?.mentionCount ?? 0;
    const badgeCount = row?.badgeCount ?? 0;
    const previous = counted.get(conversation);
    if (
      previous?.unreadCount === unreadCount &&
      previous.mentionCount === mentionCount &&
      previous.badgeCount === badgeCount
    )
      return previous;
    const next = { ...conversation, unreadCount, mentionCount, badgeCount };
    counted.set(conversation, next);
    return next;
  });
}
