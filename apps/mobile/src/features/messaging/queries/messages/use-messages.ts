import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { getMessagePage, getMessageTarget } from "../../api/context";
import { getMessageLocation, listMessages, type MessagePageQuery } from "../../api/messages";
import { messagingKeys } from "../../keys";
import { timelineFromPages } from "../../messages/message-rows";
import { messagePageSize } from "../../messages/pagination";
import { useMessagingScope } from "../../scope";
import type { Message, MessageContext } from "../../types";
import { latestHistoryKey } from "./new-messages";
import type { QueryScope } from "@/queries/keys";

const historyOptions = (
  scope: QueryScope,
  conversationId: string,
  threadId?: string,
  aroundMessageId?: string,
) =>
  infiniteQueryOptions({
    queryKey: aroundMessageId
      ? [...messagingKeys.messages(scope, conversationId, threadId), aroundMessageId]
      : latestHistoryKey(scope, { conversationId, threadId }),
    // SAFETY: the first page has no cursor; later cursors are message IDs.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const page: MessagePageQuery = {
        organizationId: scope.organizationId,
        conversationId,
        threadId,
      };
      if (pageParam) page.beforeMessageId = pageParam;
      else if (aroundMessageId) page.aroundMessageId = aroundMessageId;
      return listMessages(page, signal);
    },
    getNextPageParam: (page: Message[]) =>
      page.length === messagePageSize ? page[0]?.id : undefined,
    retry: false,
  });

/**
 * Starts reading a conversation's or thread's latest page before its screen opens, on the press
 * that opens it, so the pushed screen places its first frame from the cache. A page already in
 * the cache is not read again.
 */
export function usePrefetchHistory(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  return (conversationId: string, threadId?: string) => {
    const history = historyOptions(scope, conversationId, threadId);
    void client
      .infiniteQuery({ ...history, staleTime: Infinity })
      .then((data) => {
        const page = data.pages.at(0);
        if (page?.length)
          return client.query({
            ...contextOptions(scope, conversationId, page),
            staleTime: Infinity,
          });
      })
      .catch(() => undefined);
    if (threadId)
      void client
        .query({ ...threadRootOptions(scope, conversationId, threadId), staleTime: Infinity })
        .catch(() => undefined);
  };
}

export function useMessageHistory(
  organizationId: string,
  conversationId: string,
  threadId?: string,
  aroundMessageId?: string,
) {
  const scope = useMessagingScope(organizationId);
  const query = useInfiniteQuery(historyOptions(scope, conversationId, threadId, aroundMessageId));
  const pages = query.data?.pages ?? [];
  return {
    query,
    pages,
    messages: timelineFromPages(pages).filter((message) => message.id !== threadId),
  };
}

export function useMessageTarget(
  organizationId: string,
  conversationId: string | undefined,
  messageId: string | undefined,
) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.target(scope, conversationId ?? "", messageId ?? ""),
    queryFn:
      conversationId && messageId
        ? ({ signal }) =>
            getMessageTarget(
              { organizationId: scope.organizationId, conversationId, messageId },
              signal,
            )
        : skipToken,
    retry: false,
  });
}

/** Where a message is now. A link names the channel a thread was in when it was copied. */
export function useMessageLocation(organizationId: string, messageId: string | undefined) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.messageLocation(scope, messageId ?? ""),
    queryFn: messageId
      ? ({ signal }) =>
          getMessageLocation({ organizationId: scope.organizationId, messageId }, signal)
      : skipToken,
    retry: false,
  });
}

/**
 * A thread's root. The conversation's loaded history already holds it, so the thread screen shows
 * it in its first frame while its own read confirms it.
 */
export function useThreadRoot(organizationId: string, conversationId: string, threadId: string) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  return useQuery({
    ...threadRootOptions(scope, conversationId, threadId),
    placeholderData: () => cachedMessage(client, scope, conversationId, threadId),
  });
}

function cachedMessage(
  client: QueryClient,
  scope: QueryScope,
  conversationId: string,
  messageId: string,
) {
  for (const [, history] of client.getQueriesData<InfiniteData<Message[]>>({
    queryKey: messagingKeys.messages(scope, conversationId, undefined),
  }))
    for (const page of history?.pages ?? [])
      for (const message of page) if (message.id === messageId) return message;
  return undefined;
}

const threadRootOptions = (scope: QueryScope, conversationId: string, threadId: string) =>
  queryOptions({
    queryKey: messagingKeys.threadRoot(scope, conversationId, threadId),
    queryFn: async ({ signal }) => {
      const page = await listMessages(
        { organizationId: scope.organizationId, conversationId, aroundMessageId: threadId },
        signal,
      );
      const root = page.find((message) => message.id === threadId);
      if (!root) throw new Error("This thread is no longer available.");
      return root;
    },
    retry: false,
  });

const contextOptions = (
  scope: QueryScope,
  conversationId: string,
  page: readonly { id: string }[],
) => {
  const messageIds = page.map((message) => message.id);
  return queryOptions({
    queryKey: messagingKeys.context(scope, conversationId, messageIds),
    queryFn: ({ signal }) =>
      getMessagePage({ organizationId: scope.organizationId, messageIds }, signal),
    retry: false,
  });
};

export function useMessageContexts(
  organizationId: string,
  conversationId: string,
  pages: readonly (readonly { id: string }[])[],
) {
  const scope = useMessagingScope(organizationId);
  const results = useQueries({
    queries: pages.flatMap((page) =>
      page.length ? [contextOptions(scope, conversationId, page)] : [],
    ),
  });
  const byMessage = new Map<string, MessageContext>();
  for (const result of results)
    for (const row of result.data ?? []) byMessage.set(row.messageId, row);
  return {
    byMessage,
    loading: results.some((result) => result.isPending),
    error: results.find((result) => result.error)?.error ?? null,
    retry: () => results.forEach((result) => void result.refetch()),
  };
}
