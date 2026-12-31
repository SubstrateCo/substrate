import type { Query, QueryClient } from "@tanstack/react-query";

type RowReads = { started: number; written: number; pending: number };
const reads = new WeakMap<object, Map<string, RowReads>>();

/**
 * Only the latest read can write. A superseded read returns `newer` only once a newer
 * patch has written the row. Otherwise it returns `skip` to request reconciliation,
 * as it does when application is blocked or the list was replaced or refetched.
 */
export function startRowPatch<T>(client: QueryClient, query: Query<T>, conversationId: string) {
  const byConversation = reads.get(query) ?? new Map<string, RowReads>();
  reads.set(query, byConversation);
  const row = byConversation.get(conversationId) ?? { started: 0, written: 0, pending: 0 };
  byConversation.set(conversationId, row);
  const read = ++row.started;
  row.pending++;
  let fetched = false;
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.query === query && event.action.type === "fetch")
      fetched = true;
  });
  const stop = () => {
    unsubscribe();
    if (--row.pending === 0) byConversation.delete(conversationId);
  };
  return {
    stop,
    settle(shouldApply: () => boolean): "skip" | "newer" | "write" {
      stop();
      const replaced = client.getQueryCache().get(query.queryHash) !== query;
      if (replaced || fetched || query.state.isInvalidated) return "skip";
      if (!shouldApply()) return "skip";
      if (row.started !== read) return row.written > read ? "newer" : "skip";
      row.written = read;
      return "write";
    },
  };
}
