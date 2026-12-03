import type { Notification } from "./notification-item";
import type { getTaskAttention } from "@/api/tasks/requests";
import type { AttentionEntry } from "@/lib/agent-work/attention-inbox";

export type FocusTask = Awaited<ReturnType<typeof getTaskAttention>>["items"][number];
export type FocusItem =
  | { kind: "decision"; entry: AttentionEntry }
  | { kind: "task"; task: FocusTask };

export const focusItemId = (item: FocusItem) =>
  item.kind === "decision" ? item.entry.id : `task:${item.task.entityId}`;

export const updateSubject = (item: Notification) =>
  item.source.kind === "record" ? item.title : item.excerpt || item.title;
