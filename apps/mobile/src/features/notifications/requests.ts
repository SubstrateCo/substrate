import { readResult } from "@substrate/contracts/http-result";
import type {
  updateAccountNotificationPreferences,
  updateWorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";
import type {
  NativePushDeviceInput,
  NativePushUnregisterInput,
} from "@substrate/contracts/notifications/push";

import { api } from "@/api/client";
import type { z } from "zod";

const preferences = api.notifications.preferences;
const push = api.notifications.push;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export type AccountChange = z.input<typeof updateAccountNotificationPreferences>;
export type WorkspaceChange = Omit<
  z.input<typeof updateWorkspaceNotificationPreferences>,
  "organizationId"
>;

/** Notification settings and this device's push registration, on the web's routes. */
export const notificationRequests = {
  account: (signal?: AbortSignal) => readResult(preferences.$get({}, init(signal))),
  updateAccount: (json: AccountChange) => readResult(preferences.$patch({ json })),
  workspace: (query: { organizationId: string }, signal?: AbortSignal) =>
    readResult(preferences.workspace.$get({ query }, init(signal))),
  updateWorkspace: (json: WorkspaceChange & { organizationId: string }) =>
    readResult(preferences.workspace.$patch({ json })),
  pushConfig: (signal?: AbortSignal) => readResult(push.config.$get({}, init(signal))),
  saveDevice: (json: NativePushDeviceInput) => readResult(push.device.$put({ json })),
  removeDevice: (json: NativePushUnregisterInput) => readResult(push.device.$delete({ json })),
};
