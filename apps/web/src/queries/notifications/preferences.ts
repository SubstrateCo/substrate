import { readResult } from "@substrate/contracts/http-result";
import type { updateConversationNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useQueryDataMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";
import type { z } from "zod";

const preferences = api.notifications.preferences;

type AccountChange = Parameters<typeof preferences.$patch>[0]["json"];
type WorkspaceChange = Omit<
  Parameters<typeof preferences.workspace.$patch>[0]["json"],
  "organizationId"
>;
type ConversationChange = Omit<z.input<typeof updateConversationNotificationPreferences>, "organizationId">;

export const accountNotificationPreferencesOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.notificationPreferences(userId),
    queryFn: ({ signal }) => readResult(preferences.$get({}, { init: { signal } })),
    meta: { refreshError: "Couldn’t refresh notification settings" },
  });

export const workspaceNotificationPreferencesOptions = (
  userId: string,
  organizationId: string | null | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.workspaceNotificationPreferences(userId, organizationId ?? ""),
    queryFn: organizationId
      ? ({ signal }) =>
          readResult(
            preferences.workspace.$get({ query: { organizationId } }, { init: { signal } }),
          )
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
      readResult(
        preferences.conversations[":conversationId"].$get(
          { param: { conversationId }, query: { organizationId } },
          { init: { signal } },
        ),
      ),
  });

export function useUpdateAccountNotificationPreferences(
  userId: string,
  options?: { errorMessage?: string },
) {
  return useQueryDataMutation(
    queryKeys.notificationPreferences(userId),
    (change: AccountChange) => readResult(preferences.$patch({ json: change })),
    options,
  );
}

export function useUpdateWorkspaceNotificationPreferences(userId: string, organizationId: string) {
  return useQueryDataMutation(
    queryKeys.workspaceNotificationPreferences(userId, organizationId),
    (change: WorkspaceChange) =>
      readResult(preferences.workspace.$patch({ json: { organizationId, ...change } })),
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
      readResult(
        preferences.conversations[":conversationId"].$patch({
          param: { conversationId },
          json: { organizationId, ...change },
        }),
      ),
    { errorMessage: "We couldn’t change this setting. Try again." },
  );
}
