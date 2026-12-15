/** Touch Return is a new line; an explicit keyboard shortcut still sends. */
export function composerSendKey(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "isComposing">,
  coarsePointer: boolean,
) {
  return (
    event.key === "Enter" &&
    !event.isComposing &&
    !event.shiftKey &&
    !event.altKey &&
    (!coarsePointer || event.ctrlKey || event.metaKey)
  );
}
