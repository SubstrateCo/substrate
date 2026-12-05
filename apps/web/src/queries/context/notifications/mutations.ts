import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../../keys";
import { domainTargets, invalidateTargets } from "../../targets";
import { markNotificationGroupsRead, type GroupRead } from "./groups";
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
    onSuccess: () => invalidateTargets(client, domainTargets("notifications", organizationId)),
    onError: () => invalidateTargets(client, domainTargets("notifications", organizationId)),
  });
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

export function useSetNotificationRead(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (target: NonNullable<GroupRead> & { read: boolean }) =>
      markGroupRead({ data: { organizationId, ...target } }),
    onSettled: () => invalidateTargets(client, domainTargets("notifications", organizationId)),
  });
}
