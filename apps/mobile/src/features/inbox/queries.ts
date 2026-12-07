import type { NotificationFilter } from "@substrate/contracts/context/notification-groups";

import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

import { inboxRequests } from "./requests";
import { attentionRefetchMs } from "@/features/workspace/refresh";
import { queryKeys, type QueryScope } from "@/queries/keys";

/**
 * The Inbox's query keys. Updates sit under the workspace's notifications, so a notifications
 * hint refreshes them; Focus sits under attention, which attention-changing hints refresh.
 */
export const inboxKeys = {
  groupLists: (scope: QueryScope) => [...queryKeys.notifications(scope), "groups"] as const,
  groups: (scope: QueryScope, filter: NotificationFilter, kinds?: string) =>
    [...inboxKeys.groupLists(scope), filter, kinds ?? "all"] as const,
  events: (scope: QueryScope, groupKey?: string) =>
    groupKey
      ? ([...queryKeys.notifications(scope), "events", groupKey] as const)
      : ([...queryKeys.notifications(scope), "events"] as const),
  unread: (scope: QueryScope) => [...queryKeys.notifications(scope), "unread"] as const,
  /** Record hints refresh the whole workspace, which covers the viewer's tasks and deals. */
  responsible: (scope: QueryScope, kind: "tasks" | "deals") =>
    [...queryKeys.domain(scope, "responsible"), kind] as const,
};

const workspace = (scope: QueryScope) => ({ organizationId: scope.organizationId });

export const inboxQueries = {
  groups: (scope: QueryScope, filter: NotificationFilter, kinds?: string) =>
    infiniteQueryOptions({
      queryKey: inboxKeys.groups(scope, filter, kinds),
      // SAFETY: The first page has no cursor; later pages use the server's cursor.
      initialPageParam: undefined as string | undefined,
      queryFn: ({ signal, pageParam }) =>
        inboxRequests.groups(
          { ...workspace(scope), filter, kinds, after: pageParam, limit: 20 },
          signal,
        ),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  events: (scope: QueryScope, groupKey: string) =>
    infiniteQueryOptions({
      queryKey: inboxKeys.events(scope, groupKey),
      // SAFETY: The first page has no cursor; later pages use the server's cursor.
      initialPageParam: undefined as string | undefined,
      queryFn: ({ signal, pageParam }) =>
        inboxRequests.events(
          { ...workspace(scope), groupKey, after: pageParam, limit: 20 },
          signal,
        ),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      staleTime: 60_000,
      retry: false,
    }),
  unread: (scope: QueryScope) =>
    queryOptions({
      queryKey: inboxKeys.unread(scope),
      queryFn: ({ signal }) => inboxRequests.unread(workspace(scope), signal),
      retry: false,
    }),
  /** The workspace's Focus rows other than agent work, which Needs you lists. */
  focus: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.attentionFocus(scope),
      queryFn: ({ signal }) => inboxRequests.focus(workspace(scope), signal),
      // Hints refresh it; a new day can make work due without one.
      refetchInterval: () => attentionRefetchMs(new Date(), undefined, scope.organizationId),
      retry: false,
    }),
  assignedTasks: (scope: QueryScope, enabled: boolean) =>
    queryOptions({
      queryKey: inboxKeys.responsible(scope, "tasks"),
      queryFn: ({ signal }) => inboxRequests.assignedTasks(workspace(scope), signal),
      enabled,
      retry: false,
    }),
  ownedDeals: (scope: QueryScope, enabled: boolean) =>
    queryOptions({
      queryKey: inboxKeys.responsible(scope, "deals"),
      queryFn: ({ signal }) => inboxRequests.ownedDeals(workspace(scope), signal),
      enabled,
      retry: false,
    }),
};
