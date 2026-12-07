import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { pushStatus } from "./push-state";
import { notificationRequests, type AccountChange, type WorkspaceChange } from "./requests";
import { disablePush, enablePush, readPushEnvironment } from "@/lib/notifications/push";
import { queryKeys, type QueryScope } from "@/queries/keys";

/**
 * Settings keys. Both sit under the account's notification preferences, so a
 * notification-preferences hint refreshes them together.
 */
export const notificationSettingsKeys = {
  account: (userId: string) => queryKeys.notificationPreferences(userId),
  workspace: ({ userId, organizationId }: QueryScope) =>
    [...queryKeys.notificationPreferences(userId), "workspace", organizationId] as const,
  push: (userId: string) => [...queryKeys.account(userId), "push-state"] as const,
};

export const notificationSettingsQueries = {
  account: (userId: string) =>
    queryOptions({
      queryKey: notificationSettingsKeys.account(userId),
      queryFn: ({ signal }) => notificationRequests.account(signal),
      retry: false,
    }),
  workspace: (scope: QueryScope) =>
    queryOptions({
      queryKey: notificationSettingsKeys.workspace(scope),
      queryFn: ({ signal }) =>
        notificationRequests.workspace({ organizationId: scope.organizationId }, signal),
      retry: false,
    }),
  /** Whether the server sends native pushes, and this device's toggle state. */
  push: (userId: string) =>
    queryOptions({
      queryKey: notificationSettingsKeys.push(userId),
      queryFn: async ({ signal }) => {
        const config = await notificationRequests.pushConfig(signal);
        return pushStatus(await readPushEnvironment(userId, config.native));
      },
      retry: false,
    }),
};

export function useUpdateAccountNotifications(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: AccountChange) => notificationRequests.updateAccount(change),
    onSuccess: (preferences) =>
      client.setQueryData(notificationSettingsKeys.account(userId), preferences),
  });
}

export function useUpdateWorkspaceNotifications(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: WorkspaceChange) =>
      notificationRequests.updateWorkspace({ organizationId: scope.organizationId, ...change }),
    onSuccess: (preferences) =>
      client.setQueryData(notificationSettingsKeys.workspace(scope), preferences),
  });
}

/** Turns push on (asking for permission) or off for this device, then reads the state again. */
export function useSetPush(userId: string, sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => (enabled ? enablePush(userId, sessionId) : disablePush()),
    onSettled: () => client.invalidateQueries({ queryKey: notificationSettingsKeys.push(userId) }),
  });
}
