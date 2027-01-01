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
export type PendingNotificationRead =
  | { groupKey: NotificationGroupKey; through: string; read: boolean }
  | { all: true };

function cursorAtOrBefore(cursor: string, cutoff: ReturnType<typeof notificationPosition>) {
  const event = notificationPosition(cursor);
  return event.at < cutoff.at || (event.at === cutoff.at && event.id <= cutoff.id);
}

export function applyPendingNotificationReads(
  groups: readonly NotificationGroup[],
  pending: readonly PendingNotificationRead[],
  filter: NotificationFilter = "all",
): readonly NotificationGroup[] {
  if (pending.length === 0 || groups.length === 0) return groups;
  const cutoffs = new Map<string, ReturnType<typeof notificationPosition>>();
  const position = (through: string) => {
    let cached = cutoffs.get(through);
    if (!cached) {
      cached = notificationPosition(through);
      cutoffs.set(through, cached);
    }
    return cached;
  };
  let now: string | undefined;
  const readTimestamp = (previous: string | null) => previous ?? (now ??= new Date().toISOString());
  let next: NotificationGroup[] | undefined;
  for (let i = 0; i < groups.length; i++) {
    const item = groups[i]!;
    let unreadCount = item.unreadCount;
    let readAt = item.readAt;
    let lastRead: boolean | undefined;
    for (const op of pending) {
      if ("all" in op) {
        lastRead = true;
        unreadCount = 0;
        readAt = readTimestamp(readAt);
        continue;
      }
      if (op.groupKey !== item.groupKey) continue;
      if (
        item.newestCursor !== op.through &&
        !cursorAtOrBefore(item.newestCursor, position(op.through))
      )
        continue;
      lastRead = op.read;
      unreadCount = op.read ? 0 : item.count;
      readAt = op.read ? readTimestamp(readAt) : null;
    }
    const excluded =
      (filter === "unread" && lastRead === true) || (filter === "read" && lastRead === false);
    const unchanged = unreadCount === item.unreadCount && readAt === item.readAt;
    if (!excluded && unchanged) {
      if (next) next.push(item);
      continue;
    }
    next ??= groups.slice(0, i);
    if (!excluded) next.push(unchanged ? item : { ...item, unreadCount, readAt });
  }
  return next ?? groups;
}

export function applyPendingNotificationUnread(
  unread: boolean,
  pending: readonly PendingNotificationRead[],
): boolean {
  let next = unread;
  for (const op of pending) {
    if ("all" in op) next = false;
    else if (!op.read) next = true;
  }
  return next;
}

export function markNotificationGroupsRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
  read = true,
): void {
  const readAt = read ? new Date().toISOString() : null;
  const timestamp = (previous: string | null) => (read ? (previous ?? readAt) : null);
  let cutoff: ReturnType<typeof notificationPosition> | undefined;
  function included(cursor: string) {
    if (!target || cursor === target.through) return true;
    cutoff ??= notificationPosition(target.through);
    return cursorAtOrBefore(cursor, cutoff);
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
    if (pages.some((page, i) => page !== feed.pages[i]))
      client.setQueryData(key, { ...feed, pages });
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
    if (pages.some((page, i) => page !== feed.pages[i]))
      client.setQueryData(key, { ...feed, pages });
  }
  if (!read || target === null) {
    const key = notificationUnreadOptions(organizationId).queryKey;
    const previous = client.getQueryData(key);
    if (previous?.unread !== !read) client.setQueryData(key, { unread: !read });
  }
}
