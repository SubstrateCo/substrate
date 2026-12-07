/**
 * The related messages outside a record's own discussion, for a view that already shows that
 * discussion. `undefined` while the discussion is not known yet, so its messages never flash in.
 */
export function outsideDiscussion<T extends { conversationId: string }>(
  items: readonly T[],
  discussion: { conversationId: string | null } | undefined,
) {
  if (!discussion) return undefined;
  return items.filter((item) => item.conversationId !== discussion.conversationId);
}
