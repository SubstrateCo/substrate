import {
  mutationOptions,
  useMutation,
  useMutationState,
  useQueryClient,
  type Mutation,
  type QueryClient,
} from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../../keys";
import {
  currentViewerId,
  reconcileLocalChanges,
  type LocalChange,
} from "../../realtime/domain-policy";
import { markNotificationGroupsRead, type GroupRead, type PendingNotificationRead } from "./groups";
import { api, jsonRequest } from "@/api/client";

const markGroupRead = jsonRequest(api.context.notifications["read-group"].$post);
const markAllRead = jsonRequest(api.context.notifications["read-all"].$post);
const markEntityRead = jsonRequest(api.context.notifications["read-entity"].$post);

export type ReadToggle = NonNullable<GroupRead> & { read: boolean };

const notificationReadAllKey = (organizationId: string) =>
  [...queryKeys.notifications(organizationId), "read-all"] as const;

const notificationReadGroupKey = (organizationId: string) =>
  [...queryKeys.notifications(organizationId), "read-group"] as const;

function pendingReadFilter(organizationId: string) {
  const prefixLength = queryKeys.notifications(organizationId).length;
  return {
    mutationKey: queryKeys.notifications(organizationId),
    status: "pending" as const,
    predicate: (mutation: Mutation) => {
      const key = mutation.options.mutationKey;
      if (!key || key.length !== prefixLength + 1) return false;
      const kind = key[prefixLength];
      return kind === "read-all" || (kind === "read-group" && mutation.state.variables != null);
    },
  };
}

function pendingReadEntry(mutation: Mutation): PendingNotificationRead {
  if (mutation.options.mutationKey?.at(-1) === "read-all") return { all: true };
  // SAFETY: pendingReadFilter accepts only read-all and read-group mutations with ReadToggle variables.
  return mutation.state.variables as ReadToggle;
}

export function pendingNotificationReads(
  client: QueryClient,
  organizationId: string,
): PendingNotificationRead[] {
  return client.getMutationCache().findAll(pendingReadFilter(organizationId)).map(pendingReadEntry);
}

export function usePendingNotificationReads(organizationId: string): PendingNotificationRead[] {
  return useMutationState({
    filters: pendingReadFilter(organizationId),
    select: pendingReadEntry,
  });
}

export function markAllNotificationsReadOptions(
  client: QueryClient,
  organizationId: string,
  api = markAllRead,
  userId?: string,
) {
  return mutationOptions({
    mutationKey: notificationReadAllKey(organizationId),
    meta: { errorMessage: "Couldn’t mark updates as read." },
    mutationFn: () => api({ data: { organizationId } }),
    onMutate: () => userId ?? currentViewerId(client),
    onSuccess(_result, _vars, viewerId) {
      markNotificationGroupsRead(client, organizationId, null, true);
      return reconcileLocalChanges(
        client,
        organizationId,
        [{ domain: "notifications", scope: "read" }],
        {
          userId: viewerId,
          extraTargets: [{ queryKey: queryKeys.messageUnread(organizationId) }],
        },
      );
    },
  });
}

export function useMarkAllNotificationsRead(organizationId: string, userId?: string) {
  const client = useQueryClient();
  return useMutation(markAllNotificationsReadOptions(client, organizationId, markAllRead, userId));
}

export function setNotificationReadOptions(
  client: QueryClient,
  organizationId: string,
  api = markGroupRead,
  userId?: string,
) {
  return mutationOptions({
    mutationKey: notificationReadGroupKey(organizationId),
    mutationFn: (target: ReadToggle) => api({ data: { organizationId, ...target } }),
    onMutate: () => userId ?? currentViewerId(client),
    onSuccess(_result, target, viewerId) {
      markNotificationGroupsRead(client, organizationId, target, target.read);
      const extraTargets =
        target.read && target.groupKey.startsWith("thread:")
          ? [{ queryKey: queryKeys.messageUnread(organizationId) }]
          : undefined;
      const change: LocalChange = target.read
        ? { domain: "notifications", scope: "read" }
        : { domain: "notifications" };
      return reconcileLocalChanges(client, organizationId, [change], {
        userId: viewerId,
        extraTargets,
      });
    },
  });
}

export function useSetNotificationRead(organizationId: string, userId?: string) {
  const client = useQueryClient();
  return useMutation(setNotificationReadOptions(client, organizationId, markGroupRead, userId));
}

export function readRecordNotificationsOptions(client: QueryClient) {
  return mutationOptions({
    mutationFn: (target: { organizationId: string; entityId: string }) =>
      markEntityRead({ data: target }),
    onMutate: () => currentViewerId(client),
    onSuccess: (_result, { organizationId }, userId) =>
      reconcileLocalChanges(client, organizationId, [{ domain: "notifications", scope: "read" }], {
        userId,
      }),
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
