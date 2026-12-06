import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { domainTargets, invalidateTargets } from "../../targets";
import {
  atOrBefore,
  markNotificationGroupsRead,
  notificationUnreadOptions,
  type GroupRead,
  type NotificationEvent,
  type NotificationGroup,
} from "./groups";
import { markAllRead, markEntityRead, markGroupRead } from "@/api/context/notifications";

const notificationApi = { markGroupRead, markAllRead };

export function readNotificationsOptions(
  client: QueryClient,
  organizationId: string,
  api: { markGroupRead: typeof markGroupRead; markAllRead: typeof markAllRead } = notificationApi,
) {
  return mutationOptions({
    mutationFn: (target: GroupRead) =>
      target
        ? api.markGroupRead({ data: { organizationId, ...target } })
        : api.markAllRead({ data: { organizationId } }),
    onMutate: async (target) => {
      await client.cancelQueries({ queryKey: queryKeys.notifications(organizationId) });
      markNotificationGroupsRead(client, organizationId, target);
    },
    onSuccess: () => refreshAfterRead(client, organizationId),
    onError: () => invalidateTargets(client, domainTargets("notifications", organizationId)),
  });
}

/**
 * A read that changed something hints the reader's notifications, which refreshes them and
 * attention on every device, this one included while realtime is live; a read that changed
 * nothing left them as they were. Without live realtime the reader refreshes them itself.
 */
function refreshAfterRead(client: QueryClient, organizationId: string) {
  if (realtimeHealth.isLive(organizationId)) return;
  return invalidateTargets(client, domainTargets("notifications", organizationId));
}

export function useReadNotifications(organizationId: string) {
  const client = useQueryClient();
  return useMutation(readNotificationsOptions(client, organizationId));
}

/**
 * Reads the viewer's alerts about a record once it opens. It is quiet: the server's realtime
 * hint refreshes the notification queries.
 */
export function useReadRecordNotifications(
  organizationId: string,
  entityId: string,
  opened: boolean,
) {
  const { mutate } = useMutation({
    mutationFn: (target: { organizationId: string; entityId: string }) =>
      markEntityRead({ data: target }),
  });
  useEffect(() => {
    if (opened) mutate({ organizationId, entityId });
  }, [opened, organizationId, entityId, mutate]);
}

type ReadToggle = NonNullable<GroupRead> & { read: boolean };
type Groups = InfiniteData<{ items: NotificationGroup[] }>;
type Events = InfiniteData<{ items: NotificationEvent[] }>;

/**
 * Shows a group as unread through `through` at once, as the server will: every event up to it
 * unread, so the group counts all of them, and the unread dot on.
 */
function markNotificationGroupUnread(
  client: QueryClient,
  organizationId: string,
  { groupKey, through }: NonNullable<GroupRead>,
) {
  const lists = queryKeys.notificationGroupLists(organizationId);
  for (const [key] of client.getQueriesData<Groups>({ queryKey: lists })) {
    const readOnly = key[lists.length] === "read";
    client.setQueryData<Groups>(
      key,
      (feed) =>
        feed && {
          ...feed,
          pages: feed.pages.map((page) => ({
            ...page,
            items: page.items
              .map((item) =>
                item.groupKey === groupKey && atOrBefore(item.newestCursor, through)
                  ? { ...item, unreadCount: item.count, readAt: null }
                  : item,
              )
              .filter((item) => !readOnly || item.unreadCount === 0),
          })),
        },
    );
  }
  client.setQueriesData<Events>(
    { queryKey: queryKeys.notificationEvents(organizationId, groupKey) },
    (feed) =>
      feed && {
        ...feed,
        pages: feed.pages.map((page) => ({
          ...page,
          items: page.items.map((item) =>
            atOrBefore(item.eventCursor, through) ? { ...item, readAt: null } : item,
          ),
        })),
      },
  );
  client.setQueryData(notificationUnreadOptions(organizationId).queryKey, { unread: true });
}

/**
 * The read toggle flips the group at once and restores it if the write fails. A successful
 * toggle refreshes nothing while realtime is live: its hint reads the notifications.
 */
export function setNotificationReadOptions(client: QueryClient, organizationId: string) {
  return mutationOptions({
    mutationFn: (target: ReadToggle) => markGroupRead({ data: { organizationId, ...target } }),
    onMutate: async ({ read, ...target }) => {
      const notifications = queryKeys.notifications(organizationId);
      await client.cancelQueries({ queryKey: notifications });
      const snapshot = client.getQueriesData({ queryKey: notifications });
      if (read) markNotificationGroupsRead(client, organizationId, target);
      else markNotificationGroupUnread(client, organizationId, target);
      return { snapshot };
    },
    onError: (_error, _target, context) => {
      for (const [key, data] of context?.snapshot ?? []) client.setQueryData(key, data);
    },
    onSettled: (_result, error) =>
      error
        ? invalidateTargets(client, domainTargets("notifications", organizationId))
        : refreshAfterRead(client, organizationId),
  });
}

export function useSetNotificationRead(organizationId: string) {
  return useMutation(setNotificationReadOptions(useQueryClient(), organizationId));
}
