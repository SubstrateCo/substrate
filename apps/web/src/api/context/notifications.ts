import type { contextEntity } from "@substrate/contracts/context/input";
import type {
  notificationGroupsInput,
  notificationGroupEventsInput,
  notificationGroupReadInput,
} from "@substrate/contracts/context/notification-groups";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "../client";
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
export const getNotificationUnread = ({
  data,
  signal,
}: ApiInput<z.output<typeof workspaceInput>>) =>
  readResult(api.context.notifications.unread.$get({ query: data }, { init: { signal } }));
export const markGroupRead = ({
  data,
  signal,
}: ApiInput<z.input<typeof notificationGroupReadInput>>) =>
  readResult(api.context.notifications["read-group"].$post({ json: data }, { init: { signal } }));

export const markAllRead = ({ data, signal }: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(api.context.notifications["read-all"].$post({ json: data }, { init: { signal } }));

export const markEntityRead = ({ data, signal }: ApiInput<z.input<typeof contextEntity>>) =>
  readResult(api.context.notifications["read-entity"].$post({ json: data }, { init: { signal } }));
