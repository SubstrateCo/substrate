import type { Conversation } from "./conversations";

/**
 * A conversation the person hid stays out of their sidebar unless it has unread messages, which
 * can arrive while the hide commits, or it is the one open now, as when opened from search.
 */
export function shownInSidebar(
  conversation: Pick<Conversation, "id" | "sidebarHidden" | "unreadCount">,
  selectedId?: string,
) {
  return (
    !conversation.sidebarHidden || !!conversation.unreadCount || conversation.id === selectedId
  );
}
