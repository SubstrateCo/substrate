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

type ReadTarget = (NonNullable<GroupRead> & { read?: boolean }) | null;

function notificationReadPolicy(client: QueryClient, organizationId: string, userId?: string) {
  return {
    async onMutate(target: ReadTarget) {
      const read = target?.read ?? true;
      const keys: QueryKey[] = [
        queryKeys.notificationGroupLists(organizationId),
        queryKeys.notificationEvents(organizationId, target?.groupKey),
      ];
      // A redundant group read sends no hint. Leave any in-flight dot refresh alone.
      if (!read || !target) keys.push(queryKeys.notificationUnread(organizationId));
      await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
      return markNotificationGroupsRead(client, organizationId, target, read);
    },
    onError(_error: Error, _target: ReadTarget, rollback: (() => void) | undefined) {
      rollback?.();
      return invalidateTargets(client, domainTargets("notifications", organizationId));
    },
    onSuccess(_result: null, target: ReadTarget) {
      // While live, the reader receives the same refresh hint as their other devices.
      if (realtimeHealth.isLive(organizationId)) return;
      const targets = domainTargets("notifications", organizationId);
      if (userId)
        targets.push(
          { queryKey: queryKeys.attention(userId), exact: true },
          { queryKey: queryKeys.attentionFocus(userId, organizationId), exact: true },
        );
      // Bulk reads and thread group reads can also advance message read positions.
      if (!target || (target.read !== false && target.groupKey.startsWith("thread:")))
        targets.push({ queryKey: queryKeys.messageUnread(organizationId) });
      return invalidateTargets(client, targets);
    },
  };
}

export function readNotificationsOptions(
  client: QueryClient,
  organizationId: string,
  api = notificationApi,
  userId?: string,
) {
  return mutationOptions({
    meta: { errorMessage: "Couldn’t mark updates as read." },
    mutationFn: (target: GroupRead) =>
      target
        ? api.markGroupRead({ data: { organizationId, ...target } })
        : api.markAllRead({ data: { organizationId } }),
    ...notificationReadPolicy(client, organizationId, userId),
  });
}

export function useReadNotifications(organizationId: string, userId?: string) {
  const client = useQueryClient();
  return useMutation(readNotificationsOptions(client, organizationId, notificationApi, userId));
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
export function setNotificationReadOptions(
  client: QueryClient,
  organizationId: string,
  userId?: string,
) {
  return mutationOptions({
    mutationFn: (target: ReadToggle) => markGroupRead({ data: { organizationId, ...target } }),
    ...notificationReadPolicy(client, organizationId, userId),
  });
}

export function useSetNotificationRead(organizationId: string, userId?: string) {
  return useMutation(setNotificationReadOptions(useQueryClient(), organizationId, userId));
}
