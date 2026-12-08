/** A reply to the thread root belongs under that root in the main pane. */
export function indicatorThread(threadId: string | null, anchorMessageId: string | undefined) {
  return anchorMessageId === threadId ? null : threadId;
}

/** A missing inline indicator must always leave a composer fallback. */
export function indicatorPlacement(
  anchorMessageId: string | null | undefined,
  messageIds: ReadonlySet<string> | undefined,
  inlineVisible?: boolean,
): "inline" | "notice" {
  return !anchorMessageId ||
    (messageIds && !messageIds.has(anchorMessageId)) ||
    inlineVisible === false
    ? "notice"
    : "inline";
}
