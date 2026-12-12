import { matchQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import { messageTargetOptions } from "../context/links";
import { queryKeys } from "../keys";
import { latestMessagePage, messageHistoryCache, reusableHistory } from "./options";
import type { Message } from "@/api/messaging/requests";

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
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!messageId) return () => {};
      const { queryHash } = client.defaultQueryOptions(options);
      return cache.subscribe((event) => {
        if (event.query.queryHash === queryHash || matchQuery(historyFilter, event.query)) notify();
      });
    },
    [cache, client, historyFilter, messageId, options],
  );
  const snapshot = useCallback(() => {
    if (!messageId || client.getQueryState(options.queryKey)?.status === "error") return undefined;
    const matches = (message: Message) =>
      message.id === messageId &&
      message.conversationId === conversationId &&
      message.threadId === null &&
      !message.deletedAt;
    const latest = latestMessagePage(client, organizationId, conversationId);
    if (latest && reusableHistory(latest)) {
      const root = latest.state.data?.find(matches);
      if (root) return root;
    }
    for (const query of cache.findAll(historyFilter)) {
      if (query === latest || !reusableHistory(query)) continue;
      const root = messageHistoryCache.read(query)?.find(matches);
      if (root) return root;
    }
    return undefined;
  }, [cache, client, historyFilter, organizationId, conversationId, messageId, options.queryKey]);
  const root = useSyncExternalStore(subscribe, snapshot);
  const lookupOptions = useMemo(() => ({ ...options, enabled: !root }), [options, root]);
  const lookup = useQuery(lookupOptions);
  const data = useMemo(() => (root ? { root, message: root } : lookup.data), [root, lookup.data]);
  return { data, error: root ? null : lookup.error, refetch: lookup.refetch };
}
