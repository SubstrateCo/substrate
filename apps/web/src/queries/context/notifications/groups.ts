import type { NotificationFilter } from "@substrate/contracts/context/notification-groups";
import {
  readEvents,
  readGroups,
  type GroupRead,
} from "@substrate/contracts/notifications/inbox-reads";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import {
  getNotificationGroups,
  getNotificationGroupEvents,
  getNotificationUnread,
} from "@/api/context/notifications";

export const notificationUnreadOptions = (organizationId: string | null | undefined) =>
  queryOptions({
    queryKey: queryKeys.notificationUnread(organizationId ?? ""),
    queryFn: organizationId
      ? ({ signal }) => getNotificationUnread({ data: { organizationId }, signal })
      : skipToken,
    retry: false,
  });

export const notificationGroupsOptions = (
  organizationId: string,
  filter: NotificationFilter,
  kinds?: string,
) =>
  infiniteQueryOptions({
    queryKey: queryKeys.notificationGroups(organizationId, filter, kinds),
    // SAFETY: The first page has no cursor; later pages use the server's cursor.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      getNotificationGroups({
        data: { organizationId, filter, kinds, after: pageParam, limit: 20 },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    meta: { refreshError: "Couldn’t refresh updates" },
  });

export const notificationGroupEventsOptions = (
  organizationId: string,
  groupKey: string,
  kinds?: string,
) =>
  infiniteQueryOptions({
    queryKey: queryKeys.notificationEvents(organizationId, groupKey, kinds),
    // SAFETY: The first page has no cursor; later pages use the server's cursor.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      getNotificationGroupEvents({
        data: { organizationId, groupKey, kinds, after: pageParam, limit: 20 },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 60_000,
    retry: false,
    meta: { refreshError: "Couldn’t refresh events" },
  });

export type NotificationGroup = Awaited<ReturnType<typeof getNotificationGroups>>["items"][number];
export type NotificationEvent = Awaited<
  ReturnType<typeof getNotificationGroupEvents>
>["items"][number];
export function markNotificationGroupsRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
) {
  const readAt = new Date().toISOString();
  type GroupPage = Awaited<ReturnType<typeof getNotificationGroups>>;
  type Groups = InfiniteData<GroupPage>;
  for (const [key] of client.getQueriesData<Groups>({
    queryKey: queryKeys.notificationGroupLists(organizationId),
  })) {
    const unreadOnly = key[queryKeys.notificationGroupLists(organizationId).length] === "unread";
    client.setQueryData<Groups>(
      key,
      (feed) =>
        feed && {
          ...feed,
          pages: feed.pages.map((page) => ({
            ...page,
            items: readGroups(page.items, target, readAt, unreadOnly),
          })),
        },
    );
  }
  type Events = InfiniteData<Awaited<ReturnType<typeof getNotificationGroupEvents>>>;
  client.setQueriesData<Events>(
    { queryKey: queryKeys.notificationEvents(organizationId, target?.groupKey) },
    (feed) =>
      feed && {
        ...feed,
        pages: feed.pages.map((page) => ({
          ...page,
          items: readEvents(page.items, target?.through, readAt),
        })),
      },
  );
  if (target === null)
    client.setQueryData(notificationUnreadOptions(organizationId).queryKey, { unread: false });
}
