import type { NotificationPreview } from "./preferences.ts";

/** The parts of a feed row that decide an operating system alert's text and click target. */
export interface NoticeRow {
  kind: string;
  messageId: string | null;
  conversationId: string | null;
  entityId: string | null;
  projectEntityId: string | null;
  title: string;
  actorName: string | null;
  excerpt: string | null;
  sourceName: string | null;
}

export type NoticeTarget =
  | { kind: "message"; organizationId: string; conversationId: string; messageId: string }
  | { kind: "task"; organizationId: string; projectEntityId: string; taskEntityId: string }
  | { kind: "feed"; organizationId: string };

/** Where a click on the row's alert goes, or null when the row has nothing to open. */
export function noticeTarget(row: NoticeRow, organizationId: string): NoticeTarget | null {
  if (row.conversationId && row.messageId && ["message", "mention", "reply"].includes(row.kind))
    return {
      kind: "message",
      organizationId,
      conversationId: row.conversationId,
      messageId: row.messageId,
    };
  if (row.kind === "assignment" && row.entityId && row.projectEntityId)
    return {
      kind: "task",
      organizationId,
      projectEntityId: row.projectEntityId,
      taskEntityId: row.entityId,
    };
  return null;
}

export function noticeURL(target: NoticeTarget, rendererURL: string) {
  const paths = { message: "/messages", task: "/tasks", feed: "/notifications" };
  const destination = new URL(paths[target.kind], rendererURL);
  destination.searchParams.set("workspaceId", target.organizationId);
  if (target.kind === "message") {
    destination.searchParams.set("conversationId", target.conversationId);
    destination.searchParams.set("messageId", target.messageId);
  } else if (target.kind === "task") {
    destination.searchParams.set("projectId", target.projectEntityId);
    destination.searchParams.set("taskId", target.taskEntityId);
  }
  return destination.href;
}

function alertTitle(row: NoticeRow, count: number, hidden: boolean) {
  if (count > 1)
    return hidden
      ? `${count} new notifications`
      : `${count} new in ${row.sourceName ?? "Substrate"}`;
  if (row.kind === "assignment")
    return hidden ? "Task assigned to you" : `Task assigned: ${row.title}`;
  if (hidden || !row.sourceName) return row.title;
  return `${row.title} in ${row.sourceName}`;
}

/** The alert's title and body. The preview setting decides how much the alert shows. */
export function alertText(row: NoticeRow, count: number, preview: NotificationPreview) {
  const title = alertTitle(row, count, preview === "hidden");
  if (preview === "hidden") return { title, body: "Open Substrate to see it." };
  const sender = row.actorName ?? "Someone";
  if (preview === "sender" || !row.excerpt) return { title, body: `From ${sender}` };
  return { title, body: `${sender}: ${row.excerpt}` };
}
