import type {
  NotificationFilter,
  NotificationPage,
} from "@substrate/contracts/context/notification-groups";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";

type Workspace = { organizationId: string };
const init = (signal?: AbortSignal) => ({ init: { signal } });
const notifications = api.context.notifications;

/** The Inbox reads and writes, on the same routes as the web Inbox. */
export const inboxRequests = {
  groups: (
    query: Workspace & NotificationPage & { filter: NotificationFilter; kinds?: string },
    signal?: AbortSignal,
  ) =>
    readResult(
      notifications.groups.$get({ query: { ...query, limit: String(query.limit) } }, init(signal)),
    ),
  events: (query: Workspace & NotificationPage & { groupKey: string }, signal?: AbortSignal) =>
    readResult(
      notifications.events.$get({ query: { ...query, limit: String(query.limit) } }, init(signal)),
    ),
  unread: (query: Workspace, signal?: AbortSignal) =>
    readResult(notifications.unread.$get({ query }, init(signal))),
  readGroup: (json: Workspace & { groupKey: string; through: string; read: boolean }) =>
    readResult(notifications["read-group"].$post({ json })),
  readAll: (json: Workspace) => readResult(notifications["read-all"].$post({ json })),
  focus: (query: Workspace, signal?: AbortSignal) =>
    readResult(api.attention.focus.$get({ query }, init(signal))),
  assignedTasks: (query: Workspace, signal?: AbortSignal) =>
    readResult(api.tasks.assigned.$get({ query }, init(signal))),
  ownedDeals: (query: Workspace, signal?: AbortSignal) =>
    readResult(api.crm["owned-deals"].$get({ query }, init(signal))),
};

export type NotificationGroup = Awaited<ReturnType<typeof inboxRequests.groups>>["items"][number];
export type NotificationEvent = Awaited<ReturnType<typeof inboxRequests.events>>["items"][number];
export type Focus = Awaited<ReturnType<typeof inboxRequests.focus>>;
export type FocusWork = Focus["work"][number];
export type FocusRoutine = Focus["routines"][number];
export type FocusInvitation = Focus["invitations"][number];
export type AssignedTask = Awaited<ReturnType<typeof inboxRequests.assignedTasks>>["items"][number];
export type OwnedDeal = Awaited<ReturnType<typeof inboxRequests.ownedDeals>>["items"][number];
