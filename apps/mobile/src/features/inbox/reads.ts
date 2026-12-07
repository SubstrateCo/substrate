import {
  readEvents,
  readGroups,
  unreadEvents,
  unreadGroups,
  type GroupRead,
} from "@substrate/contracts/notifications/inbox-reads";

import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { inboxKeys } from "./queries";
import { inboxRequests, type NotificationEvent, type NotificationGroup } from "./requests";
import { queryKeys, type QueryScope } from "@/queries/keys";

type Groups = InfiniteData<{ items: NotificationGroup[] }>;
type Events = InfiniteData<{ items: NotificationEvent[] }>;
export type ReadToggle = NonNullable<GroupRead> & { read: boolean };

/** Applies a read or unread to every loaded list, as the server will return it. */
function showRead(client: QueryClient, scope: QueryScope, target: GroupRead, read: boolean) {
  const lists = inboxKeys.groupLists(scope);
  const readAt = new Date().toISOString();
  for (const [key] of client.getQueriesData<Groups>({ queryKey: lists })) {
    const filter = key[lists.length];
    client.setQueryData<Groups>(
      key,
      (feed) =>
        feed && {
          ...feed,
          pages: feed.pages.map((page) => ({
            ...page,
            items:
              read || !target
                ? readGroups(page.items, target, readAt, filter === "unread")
                : unreadGroups(page.items, target, filter === "read"),
          })),
        },
    );
  }
  client.setQueriesData<Events>(
    { queryKey: inboxKeys.events(scope, target?.groupKey) },
    (feed) =>
      feed && {
        ...feed,
        pages: feed.pages.map((page) => ({
          ...page,
          items:
            read || !target
              ? readEvents(page.items, target?.through, readAt)
              : unreadEvents(page.items, target.through),
        })),
      },
  );
  if (!read) client.setQueryData(inboxKeys.unread(scope), { unread: true });
  else if (!target) client.setQueryData(inboxKeys.unread(scope), { unread: false });
}

/**
 * Optimistic read writes. The lists change at once and come back if the write fails. A write that
 * changed something sends a notifications hint, which refreshes the lists, the Focus list and the
 * count on every device, this one too; so success reads nothing here.
 */
function useReadWrite<T>(
  scope: QueryScope,
  write: (input: T) => Promise<void>,
  target: (input: T) => { group: GroupRead; read: boolean },
) {
  const client = useQueryClient();
  const notifications = queryKeys.notifications(scope);
  return useMutation({
    mutationFn: write,
    onMutate: async (input: T) => {
      await client.cancelQueries({ queryKey: notifications });
      const snapshot = client.getQueriesData({ queryKey: notifications });
      const { group, read } = target(input);
      showRead(client, scope, group, read);
      return { snapshot };
    },
    onError: (_error, _input, context) => {
      for (const [key, data] of context?.snapshot ?? []) client.setQueryData(key, data);
      void client.invalidateQueries({ queryKey: notifications });
    },
  });
}

/** Marks one group read or unread through its newest event. */
export function useSetNotificationRead(scope: QueryScope) {
  return useReadWrite(
    scope,
    async (input: ReadToggle) => {
      await inboxRequests.readGroup({ organizationId: scope.organizationId, ...input });
    },
    ({ read, ...group }) => ({ group, read }),
  );
}

/** Marks every update in the workspace read. */
export function useReadAllNotifications(scope: QueryScope) {
  return useReadWrite(
    scope,
    async (_input: null) => {
      await inboxRequests.readAll({ organizationId: scope.organizationId });
    },
    () => ({ group: null, read: true }),
  );
}
