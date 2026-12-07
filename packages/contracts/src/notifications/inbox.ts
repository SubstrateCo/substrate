import type { AgentAvatarCode } from "../agents/index.ts";
import type { OptionalAppId } from "../apps/index.ts";
import type { ContextTargetType } from "../context/input.ts";
import type { NotificationGroupFilters } from "../context/notification-groups.ts";
import type { ConversationKind } from "../messaging/input.ts";
import { recordTypes } from "../records/registry.ts";
import type { NotificationKind } from "./alerts.ts";

/** The Updates filters: one status (Unread, All, Read) and the chosen types. */
export type InboxFilters = {
  status?: { values: readonly string[] };
  type?: { values: readonly string[] };
};

export function notificationFilterInput(value: InboxFilters): NotificationGroupFilters {
  const status = value.status?.values[0];
  const kinds = ["assignment", "mention", "message", "reply", "update"].filter((kind) =>
    value.type?.values.includes(kind),
  );
  return {
    filter: status === "read" || status === "unread" ? status : "all",
    kinds: kinds.length ? kinds.join(",") : undefined,
  };
}

/** Whether an update shows: its record's apps are on, or it names no record. */
export function showsNotification(
  item: { entityType: ContextTargetType | null },
  enabled: (app: OptionalAppId) => boolean,
) {
  return !item.entityType || recordTypes[item.entityType].apps.every(enabled);
}

export type NotificationActor =
  | { kind: "agent"; name: string; avatar: AgentAvatarCode }
  | { kind: "person"; name: string; image: string | null };

export function notificationActor(item: {
  actorName: string | null;
  actorImage: string | null;
  actorAvatar?: AgentAvatarCode | null;
}): NotificationActor {
  const name = item.actorName ?? "Someone";
  if (item.actorAvatar) return { kind: "agent", name, avatar: item.actorAvatar };
  return { kind: "person", name, image: item.actorImage };
}

/** How a record update changed the record. */
export type NotificationChange =
  | "completed"
  | "canceled"
  | "won"
  | "lost"
  | "reassigned"
  | "updated";

export type UpdateSummaryInput = {
  kind: NotificationKind;
  actorName: string | null;
  otherActorCount?: number;
  source: { kind: "record" | ConversationKind; name: string; private?: boolean };
  change?: NotificationChange | null;
};

const direct = new Set(["dm", "agent_dm"]);

/** What happened in an update, as "<people> <action> <place>". Direct messages name no place. */
export function updateSummary(item: UpdateSummaryInput) {
  const actor = item.actorName ?? "Someone";
  const others = item.otherActorCount ?? 0;
  let people = actor;
  if (others === 1) people = `${actor} and 1 other`;
  else if (others > 1) people = `${actor} and ${others} others`;
  if (item.source.kind === "record" && item.kind === "update") {
    const action = {
      completed: "completed",
      canceled: "canceled",
      won: "marked as won",
      lost: "marked as lost",
      reassigned: "reassigned",
      updated: "updated",
    }[item.change ?? "updated"];
    return { people, action, place: true };
  }
  if (item.source.kind === "record") return { people, action: "assigned you", place: true };
  if (direct.has(item.source.kind)) return { people, action: "sent you a message", place: false };
  const action = {
    mention: "mentioned you in",
    reply: "replied in a thread in",
    message: "posted in",
    assignment: "replied in a thread in",
    update: "replied in a thread in",
  }[item.kind];
  return { people, action, place: true };
}

export const dueGroupLabels = ["Overdue", "Today", "Next 7 days", "Later", "No date"] as const;
export type DueGroupLabel = (typeof dueGroupLabels)[number];

const pad = (value: number) => String(value).padStart(2, "0");

/** The date-only string seven days after `today`, or `today` when it is not a date. */
function weekAfter(today: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!match) return today;
  const end = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 7);
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
}

/**
 * Splits items into due groups, in group order, keeping the given order inside each group.
 * `today` and every due date are date-only strings, such as "2026-12-03".
 */
export function dueGroups<T>(items: readonly T[], due: (item: T) => string | null, today: string) {
  const weekEnd = weekAfter(today);
  const groups = new Map<DueGroupLabel, T[]>();
  for (const item of items) {
    const date = due(item);
    let label: DueGroupLabel = "Later";
    if (!date) label = "No date";
    else if (date < today) label = "Overdue";
    else if (date === today) label = "Today";
    else if (date <= weekEnd) label = "Next 7 days";
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return dueGroupLabels.flatMap((label) => {
    const rows = groups.get(label);
    return rows ? [{ label, items: rows }] : [];
  });
}

/** The local calendar day of `now`, as a date-only string. */
export function localDay(now: Date) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A Focus row with a detail. Messages for you open their source instead. */
export type FocusItemKey =
  | { kind: "decision"; entry: { id: string } }
  | { kind: "routine"; routine: { id: string } }
  | { kind: "work"; work: { entityId: string } }
  | { kind: "invitation"; invitation: { kind: "sharing" | "workspace"; id: string } };

export function focusItemId(item: FocusItemKey) {
  if (item.kind === "decision") return item.entry.id;
  if (item.kind === "routine") return `routine:${item.routine.id}`;
  if (item.kind === "work") return `entity:${item.work.entityId}`;
  return `${item.invitation.kind}:${item.invitation.id}`;
}

/** The Updates status filter, as the web and the app show it. */
export const updateStatusOptions = [
  { value: "unread", label: "Unread" },
  { value: "all", label: "All" },
  { value: "read", label: "Read" },
] as const;

/** The Updates type filter. "all" shows every kind. */
export const updateTypeOptions = [
  { value: "all", label: "Everything" },
  { value: "mention", label: "Mentions" },
  { value: "reply", label: "Replies" },
  { value: "assignment", label: "Assignments" },
  { value: "update", label: "Record updates" },
  { value: "message", label: "Messages" },
] as const;

export type AssignedWork<Task, Deal> = { kind: "task"; task: Task } | { kind: "deal"; deal: Deal };

/**
 * The viewer's open tasks and deals for the Assigned view, in due groups. Undated work sorts
 * last; otherwise the soonest date comes first. `filter` keeps one kind, or both with "all".
 */
export function assignedWorkGroups<
  Task extends { dueDate: string | null },
  Deal extends { expectedCloseDate: string | null },
>(tasks: readonly Task[], deals: readonly Deal[], filter: "all" | "task" | "deal", today: string) {
  const due = (work: AssignedWork<Task, Deal>) =>
    work.kind === "task" ? work.task.dueDate : work.deal.expectedCloseDate;
  const work: AssignedWork<Task, Deal>[] = [
    ...(filter === "deal" ? [] : tasks.map((task) => ({ kind: "task" as const, task }))),
    ...(filter === "task" ? [] : deals.map((deal) => ({ kind: "deal" as const, deal }))),
  ];
  const sorted = work.toSorted((a, b) => (due(a) ?? "9999").localeCompare(due(b) ?? "9999"));
  return dueGroups(sorted, due, today);
}
