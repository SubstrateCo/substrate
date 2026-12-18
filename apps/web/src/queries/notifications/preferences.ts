import { queryOptions, skipToken } from "@tanstack/react-query";

import {
  getAccountNotificationPreferences,
  getConversationNotificationPreferences,
  getWorkspaceNotificationPreferences,
  updateAccountNotificationPreferences,
  updateConversationNotificationPreferences,
  updateWorkspaceNotificationPreferences,
} from "@/api/notifications/preferences";
import { useQueryDataMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";

type AccountChange = Parameters<typeof updateAccountNotificationPreferences>[0]["data"];
type WorkspaceChange = Omit<
  Parameters<typeof updateWorkspaceNotificationPreferences>[0]["data"],
  "organizationId"
>;
type ConversationChange = Omit<
  Parameters<typeof updateConversationNotificationPreferences>[0]["data"],
  "organizationId" | "conversationId"
>;

export const accountNotificationPreferencesOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.notificationPreferences(userId),
    queryFn: ({ signal }) => getAccountNotificationPreferences(signal),
    meta: { refreshError: "Couldn’t refresh notification settings" },
  });

export const workspaceNotificationPreferencesOptions = (
  userId: string,
  organizationId: string | null | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.workspaceNotificationPreferences(userId, organizationId ?? ""),
    queryFn: organizationId
      ? ({ signal }) => getWorkspaceNotificationPreferences({ data: { organizationId }, signal })
      : skipToken,
    meta: { refreshError: "Couldn’t refresh workspace notification settings" },
  });

export const conversationNotificationPreferencesOptions = (
  userId: string,
  organizationId: string,
  conversationId: string,
) =>
  queryOptions({
    queryKey: queryKeys.conversationNotificationPreferences(userId, organizationId, conversationId),
    queryFn: ({ signal }) =>
      getConversationNotificationPreferences({ data: { organizationId, conversationId }, signal }),
  });

export function useUpdateAccountNotificationPreferences(
  userId: string,
  options?: { errorMessage?: string },
) {
  return useQueryDataMutation(
    queryKeys.notificationPreferences(userId),
    (change: AccountChange) => updateAccountNotificationPreferences({ data: change }),
    options,
  );
}

export function useUpdateWorkspaceNotificationPreferences(userId: string, organizationId: string) {
  return useQueryDataMutation(
    queryKeys.workspaceNotificationPreferences(userId, organizationId),
    (change: WorkspaceChange) =>
      updateWorkspaceNotificationPreferences({ data: { organizationId, ...change } }),
    { errorMessage: "We couldn’t change this setting. Try again." },
  );
}

export function useUpdateConversationNotificationPreferences(
  userId: string,
  organizationId: string,
  conversationId: string,
) {
  return useQueryDataMutation(
    queryKeys.conversationNotificationPreferences(userId, organizationId, conversationId),
    (change: ConversationChange) =>
      updateConversationNotificationPreferences({
        data: { organizationId, conversationId, ...change },
      }),
    { errorMessage: "We couldn’t change this setting. Try again." },
  );
}
