import {
  notificationPosition,
  type NotificationFilter,
} from "@substrate/contracts/context/notification-groups";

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
export type GroupRead = { groupKey: string; through: string } | null;

export function atOrBefore(cursor: string, through: string) {
  const event = notificationPosition(cursor);
  const cutoff = notificationPosition(through);
  return event.at < cutoff.at || (event.at === cutoff.at && event.id <= cutoff.id);
}

export function markNotificationGroupsRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
) {
  const readAt = new Date().toISOString();
  type GroupPage = Awaited<ReturnType<typeof getNotificationGroups>>;
  type Groups = InfiniteData<GroupPage>;
  const markPage = (page: GroupPage, filter: NotificationFilter) => ({
    ...page,
    items: page.items
      .map((item) => {
        if (
          target &&
          (item.groupKey !== target.groupKey || !atOrBefore(item.newestCursor, target.through))
        )
          return item;
        return { ...item, unreadCount: 0, readAt: item.readAt ?? readAt };
      })
      .filter((item) => filter !== "unread" || item.unreadCount > 0),
  });
  for (const [key] of client.getQueriesData<Groups>({
    queryKey: queryKeys.notificationGroupLists(organizationId),
  })) {
    const filter = key[queryKeys.notificationGroupLists(organizationId).length];
    client.setQueryData<Groups>(
      key,
      (feed) =>
        feed && {
          ...feed,
          pages: feed.pages.map((page) => markPage(page, filter === "unread" ? "unread" : "all")),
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
          items: page.items.map((item) =>
            !target || atOrBefore(item.eventCursor, target.through)
              ? { ...item, readAt: item.readAt ?? readAt }
              : item,
          ),
        })),
      },
  );
  if (target === null)
    client.setQueryData(notificationUnreadOptions(organizationId).queryKey, { unread: false });
}
