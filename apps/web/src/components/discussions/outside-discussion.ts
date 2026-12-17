/**
 * The related messages outside a record's own discussion, for a view that already shows that
 * discussion. `undefined` while the discussion is not known yet, so its messages never flash in.
 */
export function outsideDiscussion<
  T extends { conversationId: string; messageId?: string; threadId?: string | null },
>(
  items: readonly T[],
  discussion: { conversationId: string | null; threadId?: string | null } | undefined,
) {
  if (!discussion) return undefined;
  return items.filter(
    (item) =>
      item.conversationId !== discussion.conversationId ||
      (!!discussion.threadId &&
        item.messageId !== discussion.threadId &&
        item.threadId !== discussion.threadId),
  );
}
