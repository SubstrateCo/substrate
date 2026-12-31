import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { domainTargets, invalidateTargets } from "../../targets";
import { markNotificationGroupsRead, type GroupRead } from "./groups";
import { api, jsonRequest } from "@/api/client";

const markGroupRead = jsonRequest(api.context.notifications["read-group"].$post);
const markAllRead = jsonRequest(api.context.notifications["read-all"].$post);
const markEntityRead = jsonRequest(api.context.notifications["read-entity"].$post);
const notificationApi = { markGroupRead, markAllRead };

async function applyOptimisticRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
  read = true,
) {
  const keys: QueryKey[] = [
    queryKeys.notificationGroupLists(organizationId),
    queryKeys.notificationEvents(organizationId, target?.groupKey),
  ];
  // A single group read leaves the dot to realtime. A redundant read sends no new hint.
  if (!read || !target) keys.push(queryKeys.notificationUnread(organizationId));
  await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
  return markNotificationGroupsRead(client, organizationId, target, read);
}

export function readNotificationsOptions(
  client: QueryClient,
  organizationId: string,
  api = notificationApi,
) {
  return mutationOptions({
    meta: { errorMessage: "Couldn’t mark updates as read." },
    mutationFn: (target: GroupRead) =>
      target
        ? api.markGroupRead({ data: { organizationId, ...target } })
        : api.markAllRead({ data: { organizationId } }),
    onMutate: (target) => applyOptimisticRead(client, organizationId, target),
    onSuccess: (_result, target) => refreshAfterRead(client, organizationId, target),
    onError: (_error, _target, rollback) => {
      rollback?.();
      return invalidateTargets(client, domainTargets("notifications", organizationId));
    },
  });
}

/**
 * A read that changed something hints the reader's notifications, which refreshes them and
 * attention on every device, this one included while realtime is live; a read that changed
 * nothing left them as they were. Without live realtime the reader refreshes them itself.
 */
function refreshAfterRead(
  client: QueryClient,
  organizationId: string,
  target: GroupRead,
  read = true,
) {
  if (realtimeHealth.isLive(organizationId)) return;
  // Bulk reads and thread group reads can also advance message read positions.
  return invalidateTargets(client, [
    ...domainTargets("notifications", organizationId),
    ...(read && (!target || target.groupKey.startsWith("thread:"))
      ? [{ queryKey: queryKeys.messageUnread(organizationId) }]
      : []),
  ]);
}

export function useReadNotifications(organizationId: string) {
  const client = useQueryClient();
  return useMutation(readNotificationsOptions(client, organizationId));
}

export function readRecordNotificationsOptions(client: QueryClient) {
  return mutationOptions({
    mutationFn: (target: { organizationId: string; entityId: string }) =>
      markEntityRead({ data: target }),
    onSuccess: (_result, { organizationId }) => {
      if (!realtimeHealth.isLive(organizationId))
        return invalidateTargets(client, domainTargets("notifications", organizationId));
    },
  });
}

/** Reads the viewer's alerts about a record once it opens. */
export function useReadRecordNotifications(
  organizationId: string,
  entityId: string,
  opened: boolean,
) {
  const { mutate } = useMutation(readRecordNotificationsOptions(useQueryClient()));
  useEffect(() => {
    if (opened) mutate({ organizationId, entityId });
  }, [opened, organizationId, entityId, mutate]);
}

type ReadToggle = NonNullable<GroupRead> & { read: boolean };

/**
 * The read toggle flips the group at once and restores it if the write fails. A successful
 * toggle refreshes nothing while realtime is live: its hint reads the notifications.
 */
export function setNotificationReadOptions(client: QueryClient, organizationId: string) {
  return mutationOptions({
    mutationFn: (target: ReadToggle) => markGroupRead({ data: { organizationId, ...target } }),
    onMutate: (target) => applyOptimisticRead(client, organizationId, target, target.read),
    onError: (_error, _target, rollback) => rollback?.(),
    onSettled: (_result, error, target) =>
      error
        ? invalidateTargets(client, domainTargets("notifications", organizationId))
        : refreshAfterRead(client, organizationId, target, target.read),
  });
}

export function useSetNotificationRead(organizationId: string) {
  return useMutation(setNotificationReadOptions(useQueryClient(), organizationId));
}
