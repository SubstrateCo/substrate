import {
  notificationPosition,
  type NotificationFilter,
  type NotificationGroupKey,
} from "@substrate/contracts/context/notification-groups";
import { readResult } from "@substrate/contracts/http-result";

import {
  infiniteQueryOptions,
  queryOptions,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { api, type Api, type ApiData } from "@/api/client";

const notifications = api.context.notifications;

export const notificationUnreadOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.notificationUnread(organizationId),
    queryFn: ({ signal }) =>
      readResult(notifications.unread.$get({ query: { organizationId } }, { init: { signal } })),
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
      readResult(
        notifications.groups.$get(
          { query: { organizationId, filter, kinds, after: pageParam, limit: "20" } },
          { init: { signal } },
        ),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    meta: { refreshError: "Couldn’t refresh updates" },
  });

export const notificationGroupEventsOptions = (
  organizationId: string,
  groupKey: NotificationGroupKey,
  kinds?: string,
) =>
  infiniteQueryOptions({
    queryKey: queryKeys.notificationEvents(organizationId, groupKey, kinds),
    // SAFETY: The first page has no cursor; later pages use the server's cursor.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      readResult(
        notifications.events.$get(
          { query: { organizationId, groupKey, kinds, after: pageParam, limit: "20" } },
          { init: { signal } },
        ),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 60_000,
    retry: false,
    meta: { refreshError: "Couldn’t refresh events" },
  });

type NotificationGroupPage = ApiData<Api["context"]["notifications"]["groups"]["$get"]>;
type NotificationEventPage = ApiData<Api["context"]["notifications"]["events"]["$get"]>;
export type NotificationGroup = NotificationGroupPage["items"][number];
export type NotificationEvent = NotificationEventPage["items"][number];
export type GroupRead = { groupKey: NotificationGroupKey; through: string } | null;

export function markNotificationGroupsRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
  read = true,
) {
  const readAt = read ? new Date().toISOString() : null;
  const timestamp = (previous: string | null) => (read ? (previous ?? readAt) : null);
  let cutoff: ReturnType<typeof notificationPosition> | undefined;
  function included(cursor: string) {
    if (!target || cursor === target.through) return true;
    cutoff ??= notificationPosition(target.through);
    const event = notificationPosition(cursor);
    return event.at < cutoff.at || (event.at === cutoff.at && event.id <= cutoff.id);
  }
  const undo: (() => void)[] = [];
  function write<T>(key: QueryKey, previous: T | undefined, next: T) {
    const cache = client.getQueryCache();
    const { queryHash } = client.defaultQueryOptions({ queryKey: key });
    const original = cache.get(queryHash);
    const version = (original?.state.dataUpdateCount ?? 0) + 1;
    client.setQueryData(key, next);
    const query = original ?? cache.get(queryHash);
    if (!query) return;
    // A failed toggle must not recreate a cleared feed or undo a newer response.
    undo.push(() => {
      if (cache.get(queryHash) !== query || query.state.dataUpdateCount !== version) return;
      if (previous !== undefined) client.setQueryData(key, previous);
      else if (original || query.getObserversCount()) query.reset();
      else cache.remove(query);
    });
  }
  type Groups = InfiniteData<NotificationGroupPage>;
  const lists = queryKeys.notificationGroupLists(organizationId);
  for (const [key, feed] of client.getQueriesData<Groups>({ queryKey: lists })) {
    if (!feed) continue;
    const excludeChanged = key[lists.length] === (read ? "unread" : "read");
    const pages = feed.pages.map((page) => {
      let items: NotificationGroup[] | undefined;
      for (let i = page.items.length - 1; i >= 0; i--) {
        const item = page.items[i]!;
        if (target && item.groupKey !== target.groupKey) continue;
        const unreadCount = read ? 0 : item.count;
        const at = timestamp(item.readAt);
        if (!excludeChanged && item.unreadCount === unreadCount && at === item.readAt) continue;
        if (!included(item.newestCursor)) continue;
        items ??= page.items.slice();
        if (excludeChanged) items.splice(i, 1);
        else items[i] = { ...item, unreadCount, readAt: at };
      }
      return items ? { ...page, items } : page;
    });
    if (pages.some((page, i) => page !== feed.pages[i])) write(key, feed, { ...feed, pages });
  }
  type Events = InfiniteData<NotificationEventPage>;
  const events = queryKeys.notificationEvents(organizationId, target?.groupKey);
  for (const [key, feed] of client.getQueriesData<Events>({ queryKey: events })) {
    if (!feed) continue;
    const pages = feed.pages.map((page) => {
      let items: NotificationEvent[] | undefined;
      for (const [i, item] of page.items.entries()) {
        const at = timestamp(item.readAt);
        if (at === item.readAt || !included(item.eventCursor)) continue;
        items ??= page.items.slice();
        items[i] = { ...item, readAt: at };
      }
      return items ? { ...page, items } : page;
    });
    if (pages.some((page, i) => page !== feed.pages[i])) write(key, feed, { ...feed, pages });
  }
  if (!read || target === null) {
    const key = notificationUnreadOptions(organizationId).queryKey;
    const previous = client.getQueryData(key);
    if (previous?.unread !== !read) write(key, previous, { unread: !read });
  }
  return () => {
    for (const restore of undo) restore();
  };
}
