import type { ContextSearchKind } from "@substrate/contracts/context/input";
import { markJoined, searchResultItems } from "@substrate/contracts/context/search-items";
import type { EntityType } from "@substrate/contracts/records";

import { infiniteQueryOptions, useQueryClient, type InfiniteData } from "@tanstack/react-query";

import { useEffect, useState } from "react";

import { searchContext } from "@/features/messaging/api/context";
import { useJoinChannel } from "@/features/messaging/queries/conversations/use-conversation-management";
import { recordTargetFor, type RecordTarget } from "@/lib/navigation";
import { queryKeys, type QueryScope } from "@/queries/keys";

export const searchKindLabels = {
  all: "All",
  task: "Tasks",
  project: "Projects",
  message: "Messages",
  channel: "Channels",
} as const satisfies Partial<Record<ContextSearchKind, string>>;
export type SearchKind = keyof typeof searchKindLabels;

/** The tabs search offers. Tasks and Projects need the Tasks app, as on the web. */
export function searchKinds(tasksEnabled: boolean): SearchKind[] {
  return tasksEnabled
    ? ["all", "task", "project", "message", "channel"]
    : ["all", "message", "channel"];
}

const pageSize = 30;

export type SearchHit = Awaited<ReturnType<typeof searchContext>>[number];

/** Where a result opens on the phone: a record screen, or a conversation at a message. */
export type SearchDestination =
  | { kind: "record"; target: RecordTarget }
  | { kind: "conversation"; conversationId: string; messageId?: string };

const destinations = {
  record: ({
    entityType,
    entityId,
    location,
  }: {
    entityType: Parameters<typeof recordTargetFor>[0];
    entityId: string;
    location?: string | null;
  }): SearchDestination => ({
    kind: "record",
    target: recordTargetFor(entityType, entityId, location),
  }),
  message: (conversationId: string, messageId?: string): SearchDestination => ({
    kind: "conversation",
    conversationId,
    messageId,
  }),
};

/** Each hit with where it opens, without records whose app is off (shared with the web). */
export function searchResults(
  hits: SearchHit[],
  apps: { entityEnabled: (type: EntityType) => boolean },
) {
  return searchResultItems(hits, apps, destinations);
}

export type SearchResult = ReturnType<typeof searchResults>[number];

type SearchScope = { query: string; kind: SearchKind };

export const searchPagesOptions = (scope: QueryScope, { query, kind }: SearchScope) =>
  infiniteQueryOptions({
    queryKey: [...queryKeys.domain(scope, "search"), { query, kind }] as const,
    // SAFETY: the first page has no cursor; later pages pass the last result id.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      searchContext(
        { organizationId: scope.organizationId, query, kind, after: pageParam, limit: pageSize },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.length === pageSize ? lastPage.at(-1)?.id : undefined,
    retry: false,
  });

/** The query and tab once they settle for 200ms, as the web search waits before it reads. */
export function useSettledSearch(query: string, kind: SearchKind) {
  const [settled, setSettled] = useState({ query, kind });
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ query, kind }), 200);
    return () => clearTimeout(timer);
  }, [query, kind]);
  return { ...settled, pending: settled.query !== query || settled.kind !== kind };
}

/** Joins a channel from search and marks it joined in the shown results. */
export function useJoinSearchChannel(scope: QueryScope, search: SearchScope) {
  const client = useQueryClient();
  const join = useJoinChannel(scope.organizationId);
  const key = searchPagesOptions(scope, search).queryKey;
  return {
    ...join,
    mutate: (conversationId: string, options?: { onError?: (error: Error) => void }) =>
      join.mutate(conversationId, {
        onError: options?.onError,
        onSuccess: () =>
          client.setQueryData<InfiniteData<SearchHit[], string | undefined>>(
            key,
            (data) => data && { ...data, pages: markJoined(data.pages, conversationId) },
          ),
      }),
  };
}
