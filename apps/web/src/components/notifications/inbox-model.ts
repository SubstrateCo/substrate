import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { OptionalAppId } from "@substrate/contracts/apps";
import type { ContextEntityType } from "@substrate/contracts/context/input";
import type { NotificationGroupFilters } from "@substrate/contracts/context/notification-groups";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import {
  accessNotificationKinds,
  isAccessNotification,
  type NotificationKind,
} from "@substrate/contracts/notifications/alerts";
import { recordTypes } from "@substrate/contracts/records";

import type { KeyboardEvent } from "react";

import type { FilterValue } from "@/components/filters";
import type { TaskDisplayFields } from "@/components/tasks/task-fields";
import type { ActorIdentity } from "@/lib/actors/identity";
import type { AttentionEntry } from "@/lib/agent-work/attention/inbox";
import { formatDateOnly, parseDateOnly } from "@/lib/format/date";
import { messageLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";
import type { Focus } from "@/queries/attention/options";
import type { NotificationEvent, NotificationGroup } from "@/queries/context/notifications/groups";

export type Notification = {
  id: string;
  kind: NotificationKind;
  title: string;
  actorName: string | null;
  actorImage: string | null;
  actorAvatar?: AgentAvatarCode | null;
  actorProvider?: ExternalProvider | null;
  reactionEmoji?: string | null;
  source: { kind: "record" | ConversationKind; name: string; private?: boolean };
  excerpt: string | null;
  change?: NotificationGroup["change"];
  accessLevel?: PermissionLevel | null;
  entityType: ContextEntityType | null;
  link: RecordLink | null;
  read: boolean;
  createdAt: string;
  count?: number;
  unreadCount?: number;
  otherActorCount?: number;
  mixedKinds?: boolean;
};

export type FocusWork = Focus["work"][number];
export type FocusRoutine = Focus["routines"][number];
export type FocusInvitation = Focus["invitations"][number];
export type FocusAccessRequest = Focus["accessRequests"][number];
export type FocusItem =
  | { kind: "decision"; entry: AttentionEntry }
  | { kind: "routine"; routine: FocusRoutine }
  | { kind: "work"; work: FocusWork }
  | { kind: "access"; request: FocusAccessRequest }
  | { kind: "invitation"; invitation: FocusInvitation };

export function focusItemId(item: FocusItem) {
  switch (item.kind) {
    case "decision":
      return item.entry.id;
    case "routine":
      return `routine:${item.routine.id}`;
    case "work":
      return `entity:${item.work.entityId}`;
    case "access":
      return `access:${item.request.id}`;
    case "invitation":
      return `${item.invitation.kind}:${item.invitation.id}`;
  }
}

export type NotificationFilters = FilterValue<"status" | "type">;

const standardKinds = ["assignment", "mention", "message", "reply", "reaction", "update"] as const;

export function notificationFilterInput(value: NotificationFilters): NotificationGroupFilters {
  const status = value.status?.values[0];
  const chosen = value.type?.values;
  const kinds: string[] = standardKinds.filter((kind) => chosen?.includes(kind));
  if (chosen?.includes("access")) kinds.push(...accessNotificationKinds);
  return {
    filter: status === "read" || status === "unread" ? status : "all",
    kinds: kinds.length ? kinds.join(",") : undefined,
  };
}

export function showsNotification(
  item: Pick<NotificationEvent | NotificationGroup, "entityType">,
  enabled: (app: OptionalAppId) => boolean,
) {
  return !item.entityType || recordTypes[item.entityType].apps.every(enabled);
}

export function notificationPresentation(
  organizationId: string,
  item: NotificationEvent | NotificationGroup,
): Notification {
  let link: RecordLink | null = null;
  if (item.conversationId) {
    link = messageLink(organizationId, item.conversationId, item.messageId!, undefined, "auto");
  } else if (item.entityType && item.entityId) {
    link = recordLink(organizationId, {
      entityType: item.entityType,
      entityId: item.entityId,
      location: item.location,
    });
  }
  return {
    ...item,
    read: "unreadCount" in item ? item.unreadCount === 0 : !!item.readAt,
    link,
  };
}

export function notificationActor(item: {
  actorName: string | null;
  actorImage: string | null;
  actorAvatar?: AgentAvatarCode | null;
  actorProvider?: ExternalProvider | null;
}): ActorIdentity {
  const name = item.actorName ?? "Someone";
  return item.actorAvatar
    ? { kind: "agent", name, avatar: item.actorAvatar, provider: item.actorProvider ?? null }
    : { kind: "person", name, image: item.actorImage };
}

const direct = new Set(["dm", "agent_dm"]);
const accessActions = {
  access_granted: "shared",
  access_changed: "changed your access to",
  access_removed: "removed your access to",
  access_requested: "requested access to",
  access_denied: "denied your access request for",
} as const;
const recordUpdateActions = {
  completed: "completed",
  canceled: "canceled",
  reassigned: "reassigned",
  updated: "updated",
} as const;
const messageActions = {
  mention: "mentioned you in",
  reply: "replied in a thread in",
  message: "posted in",
  assignment: "replied in a thread in",
  update: "replied in a thread in",
} as const;

export function updateSummary(
  item: Pick<
    Notification,
    "kind" | "actorName" | "otherActorCount" | "source" | "change" | "reactionEmoji" | "entityType"
  >,
  display: TaskDisplayFields,
) {
  const actor = item.actorName ?? "Someone";
  const others = item.otherActorCount ?? 0;
  let people = actor;
  if (others === 1) people = `${actor} and 1 other`;
  else if (others > 1) people = `${actor} and ${others} others`;
  if (isAccessNotification(item.kind)) {
    return {
      people,
      action: accessActions[item.kind],
      place: true,
      suffix: item.kind === "access_granted" ? "with you" : undefined,
    };
  }
  if (item.kind === "reaction")
    return {
      people,
      action: `reacted${item.reactionEmoji ? ` ${item.reactionEmoji}` : ""} to your message`,
      place: false,
    };
  if (item.source.kind === "record") {
    if (item.entityType === "task") {
      const assignment = item.kind === "assignment" || item.change === "reassigned";
      const status = item.change === "completed" || item.change === "canceled";
      if ((assignment && !display.assignee) || (status && !display.status))
        return { people, action: "updated", place: true };
    }
    const action =
      item.kind === "update" ? recordUpdateActions[item.change ?? "updated"] : "assigned you";
    return { people, action, place: true };
  }
  if (direct.has(item.source.kind)) return { people, action: "sent you a message", place: false };
  return { people, action: messageActions[item.kind], place: true };
}

const dueGroupLabels = ["Overdue", "Today", "Next 7 days", "Later", "No date"] as const;
type DueGroupLabel = (typeof dueGroupLabels)[number];

export function dueGroups<T>(items: readonly T[], due: (item: T) => string | null, today: string) {
  const start = parseDateOnly(today);
  const weekEnd = start
    ? formatDateOnly(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7))
    : today;
  const groups = Map.groupBy(items, (item): DueGroupLabel => {
    const date = due(item);
    if (!date) return "No date";
    if (date < today) return "Overdue";
    if (date === today) return "Today";
    return date <= weekEnd ? "Next 7 days" : "Later";
  });
  return dueGroupLabels.flatMap((label) => {
    const rows = groups.get(label);
    return rows ? [{ label, items: rows }] : [];
  });
}

export function navigateInboxRows(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[event.key];
  if (!step || !(event.target instanceof HTMLElement) || !event.target.matches("[data-inbox-row]"))
    return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-inbox-row]")];
  const nextIndex = rows.indexOf(event.target) + step;
  const next = nextIndex >= 0 ? rows.at(nextIndex) : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}
