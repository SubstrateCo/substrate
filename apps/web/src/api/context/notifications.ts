import type {
  notificationGroupsInput,
  notificationGroupEventsInput,
} from "@substrate/contracts/context/notification-groups";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

export const getNotificationGroups = ({
  data,
  signal,
}: ApiInput<z.output<typeof notificationGroupsInput>>) =>
  readResult(
    api.context.notifications.groups.$get(
      { query: { ...data, limit: String(data.limit) } },
      { init: { signal } },
    ),
  );
export const getNotificationGroupEvents = ({
  data,
  signal,
}: ApiInput<z.output<typeof notificationGroupEventsInput>>) =>
  readResult(
    api.context.notifications.events.$get(
      { query: { ...data, limit: String(data.limit) } },
      { init: { signal } },
    ),
  );
export const getNotificationUnread = get(api.context.notifications.unread.$get);
export const markGroupRead = jsonRequest(api.context.notifications["read-group"].$post);

export const markAllRead = jsonRequest(api.context.notifications["read-all"].$post);

export const markEntityRead = jsonRequest(api.context.notifications["read-entity"].$post);
