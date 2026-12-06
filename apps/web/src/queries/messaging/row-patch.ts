import type { Query, QueryClient } from "@tanstack/react-query";

const reads = new WeakMap<object, Map<string, number>>();
let readCount = 0;

/**
 * Starts a patch of one conversation's row in a loaded list, before the read that returns the
 * row. `settle` decides what to do with the row: `skip` when the patch must not apply or the list
 * started a read meanwhile, whose result may predate this one; `newer` when a newer patch of the
 * conversation applies its own row; `write` otherwise.
 */
export function startRowPatch<T>(client: QueryClient, query: Query<T>, conversationId: string) {
  const byConversation = reads.get(query) ?? new Map<string, number>();
  reads.set(query, byConversation);
  const read = ++readCount;
  byConversation.set(conversationId, read);
  let fetched = false;
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.query === query && event.action.type === "fetch")
      fetched = true;
  });
  return {
    stop,
    settle(shouldApply: () => boolean): "skip" | "newer" | "write" {
      stop();
      if (!shouldApply() || fetched || client.getQueryCache().get(query.queryHash) !== query)
        return "skip";
      if (byConversation.get(conversationId) !== read) return "newer";
      byConversation.delete(conversationId);
      return "write";
    },
  };
}
