import type { Query, QueryClient } from "@tanstack/react-query";

const reads = new WeakMap<object, Map<string, number>>();
let readCount = 0;

/**
 * Starts a row read. `settle` returns `skip` if application is blocked or the list was replaced
 * or refetched, `newer` if another patch owns the row, or `write`. A full-list read can carry
 * an older snapshot, so it requires reconciliation.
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
