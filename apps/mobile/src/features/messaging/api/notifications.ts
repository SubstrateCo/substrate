import { readResult } from "@substrate/contracts/http-result";
import type { NotificationLevel } from "@substrate/contracts/notifications/preferences";

import type { ConversationTarget } from "./conversations";
import { api } from "@/api/client";

const preferences = api.notifications.preferences;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export const getWorkspaceNotificationPreferences = (
  query: { organizationId: string },
  signal?: AbortSignal,
) => readResult(preferences.workspace.$get({ query }, init(signal)));

export const getConversationNotificationPreferences = (
  { conversationId, ...query }: ConversationTarget,
  signal?: AbortSignal,
) =>
  readResult(
    preferences.conversations[":conversationId"].$get(
      { param: { conversationId }, query },
      init(signal),
    ),
  );

export const updateConversationNotificationPreferences = ({
  conversationId,
  ...json
}: ConversationTarget & { level?: NotificationLevel | null; mutedUntil?: string | null }) =>
  readResult(
    preferences.conversations[":conversationId"].$patch({ param: { conversationId }, json }),
  );
