import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { updateConversationNotificationPreferences as conversationChange } from "@substrate/contracts/notifications/preferences";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

type Workspace = { organizationId: string };
const preferences = api.notifications.preferences;

export const getAccountNotificationPreferences = (signal?: AbortSignal) =>
  readResult(preferences.$get({}, { init: { signal } }));

export const updateAccountNotificationPreferences = jsonRequest(preferences.$patch);

export const getWorkspaceNotificationPreferences = get(preferences.workspace.$get);

export const updateWorkspaceNotificationPreferences = jsonRequest(preferences.workspace.$patch);

export const getConversationNotificationPreferences = ({
  data: { conversationId, ...query },
  signal,
}: ApiInput<Workspace & { conversationId: string }>) =>
  readResult(
    preferences.conversations[":conversationId"].$get(
      { param: { conversationId }, query },
      { init: { signal } },
    ),
  );

export const updateConversationNotificationPreferences = ({
  data: { conversationId, ...json },
  signal,
}: ApiInput<z.input<typeof conversationChange> & { conversationId: string }>) =>
  readResult(
    preferences.conversations[":conversationId"].$patch(
      { param: { conversationId }, json },
      { init: { signal } },
    ),
  );
