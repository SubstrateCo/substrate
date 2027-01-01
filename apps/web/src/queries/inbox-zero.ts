import type { InboxConfig } from "@substrate/contracts/inbox-zero";

import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "./cached-data";
import { useInvalidatingMutation } from "./invalidation";
import { queryKeys } from "./keys";
import { configureInboxZero, listInboxZero } from "@/api/inbox-zero";

export const inboxZeroOptions = (organizationId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.inboxZero(organizationId),
    // SAFETY: The first page has no cursor; the server supplies subsequent cursors.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      listInboxZero({ data: { organizationId, cursor: pageParam, limit: "30" }, signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

export const inboxZeroCache = cachedQuery<typeof inboxZeroOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.inboxZero("")),
});

export function useInboxZero(organizationId: string, enabled: boolean) {
  return useInfiniteQuery({ ...inboxZeroOptions(organizationId), enabled });
}

export function useConfigureInboxZero(organizationId: string) {
  return useInvalidatingMutation(
    (config: InboxConfig) => configureInboxZero({ data: { ...config, organizationId } }),
    [{ queryKey: queryKeys.inboxZero(organizationId) }],
    { errorMessage: "We couldn’t save your inbox settings. Please try again." },
  );
}
