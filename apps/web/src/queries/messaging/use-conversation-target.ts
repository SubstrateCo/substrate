import { matchQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import { messageTargetOptions } from "../context/links";
import { queryKeys } from "../keys";
import { hasHistoryPatch } from "./messages/history-patches";
import { messageHistoryCache } from "./options";

export function useConversationTarget(
  organizationId: string,
  conversationId: string,
  messageId?: string,
) {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const options = useMemo(
    () => messageTargetOptions(organizationId, conversationId, messageId),
    [organizationId, conversationId, messageId],
  );
  const historyFilter = useMemo(
    () => ({ queryKey: queryKeys.messages(organizationId, conversationId) }),
    [organizationId, conversationId],
  );
  const targetFilter = useMemo(() => ({ queryKey: options.queryKey, exact: true }), [options]);
  const subscribe = useCallback(
    (notify: () => void) =>
      cache.subscribe((event) => {
        if (matchQuery(historyFilter, event.query) || matchQuery(targetFilter, event.query))
          notify();
      }),
    [cache, historyFilter, targetFilter],
  );
  const snapshot = useCallback(() => {
    if (!messageId || client.getQueryState(options.queryKey)?.status === "error") return undefined;
    for (const query of cache.findAll(historyFilter)) {
      const settled = query.state.status === "success" && query.state.fetchStatus === "idle";
      const fresh = !query.isStale() && !query.state.isInvalidated && !hasHistoryPatch(query);
      if (!query.isActive() || !fresh || !settled) continue;
      const root = messageHistoryCache
        .read(query)
        ?.find(
          (message) =>
            message.id === messageId &&
            message.conversationId === conversationId &&
            message.threadId === null &&
            !message.deletedAt,
        );
      if (root) return root;
    }
    return undefined;
  }, [cache, client, historyFilter, conversationId, messageId, options.queryKey]);
  // Keep this derived, not seeded into the target cache: invalidation or loss of the authorized
  // history must immediately restore the server lookup, including moved-message recovery.
  const root = useSyncExternalStore(subscribe, snapshot);
  const lookupOptions = useMemo(() => ({ ...options, enabled: !root }), [options, root]);
  const lookup = useQuery(lookupOptions);
  const data = useMemo(() => (root ? { root, message: root } : lookup.data), [root, lookup.data]);
  return { data, error: root ? null : lookup.error, refetch: lookup.refetch };
}
