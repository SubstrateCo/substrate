function countByThread(threadIds: readonly string[]) {
  const counts = new Map<string, number>();
  for (const id of threadIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

export function unreadRepliesByThread({
  opening,
  live,
  opened,
  openThreadId,
}: {
  opening: readonly string[];
  live: readonly string[];
  opened: readonly string[];
  openThreadId?: string;
}) {
  const counts = countByThread(live);
  for (const [id, count] of countByThread(opening))
    if (!opened.includes(id)) counts.set(id, Math.max(count, counts.get(id) ?? 0));
  if (openThreadId) counts.delete(openThreadId);
  return counts;
}

export type UnreadOpening = {
  conversationId: string;
  messageId: string | null;
  replyThreadIds: string[];
  openedThreadIds: string[];
};

export type UnreadOpeningView = {
  next?: UnreadOpening;
  ready: boolean;
  messageId: string | null;
  unreadReplies: Map<string, number>;
};

/**
 * Where a conversation opens and which threads show new replies, as the conversation was when it
 * opened. The first unread row read for a conversation fixes the opening; opening a thread clears
 * its own badge. Returns the opening to keep when it changes, and what the view shows.
 */
export function unreadOpening(
  opening: UnreadOpening | undefined,
  row: { firstUnreadMessageId?: string | null; unreadReplyThreadIds: string[] } | undefined,
  {
    conversationId,
    openThreadId,
    pending,
  }: { conversationId: string; openThreadId?: string; pending: boolean },
): UnreadOpeningView {
  if (opening?.conversationId === conversationId) {
    const next =
      openThreadId && !opening.openedThreadIds.includes(openThreadId)
        ? { ...opening, openedThreadIds: [...opening.openedThreadIds, openThreadId] }
        : undefined;
    return {
      next,
      ready: true,
      messageId: opening.messageId,
      unreadReplies: unreadRepliesByThread({
        opening: opening.replyThreadIds,
        live: row?.unreadReplyThreadIds ?? [],
        opened: (next ?? opening).openedThreadIds,
        openThreadId,
      }),
    };
  }
  if (pending) return { ready: false, messageId: null, unreadReplies: new Map<string, number>() };
  const messageId = row?.firstUnreadMessageId ?? null;
  const replyThreadIds = row?.unreadReplyThreadIds ?? [];
  return {
    next: {
      conversationId,
      messageId,
      replyThreadIds,
      openedThreadIds: openThreadId ? [openThreadId] : [],
    },
    ready: true,
    messageId,
    unreadReplies: unreadRepliesByThread({
      opening: replyThreadIds,
      live: replyThreadIds,
      opened: [],
      openThreadId,
    }),
  };
}
