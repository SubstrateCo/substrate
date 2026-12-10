import type { AgentAlert } from "../attention.ts";
import type { ContextTargetType } from "../context/input.ts";
import { recordTypes } from "../records/registry.ts";
import type { NotificationKind } from "./alerts.ts";
import type { NotificationPreview } from "./preferences.ts";

/** The parts of a feed row that decide an operating system alert's text and click target. */
export interface NoticeRow {
  kind: NotificationKind;
  messageId: string | null;
  conversationId: string | null;
  entityId: string | null;
  entityType: ContextTargetType | null;
  location: string | null;
  title: string;
  actorName: string | null;
  excerpt: string | null;
  sourceName: string | null;
}

export type NoticeTarget =
  | { kind: "message"; organizationId: string; conversationId: string; messageId: string }
  | {
      kind: "record";
      organizationId: string;
      entityType: ContextTargetType;
      entityId: string;
      location: string | null;
    }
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
  if (row.entityId && row.entityType)
    return {
      kind: "record",
      organizationId,
      entityType: row.entityType,
      entityId: row.entityId,
      location: row.location,
    };
  return null;
}

export function noticeURL(target: NoticeTarget, rendererURL: string) {
  const paths = { message: "/messages", record: "/notifications", feed: "/notifications" };
  const destination = new URL(paths[target.kind], rendererURL);
  destination.searchParams.set("workspaceId", target.organizationId);
  if (target.kind === "message") {
    destination.searchParams.set("conversationId", target.conversationId);
    destination.searchParams.set("messageId", target.messageId);
    destination.searchParams.set("messageView", "auto");
  } else if (target.kind === "record") {
    const routes = {
      task: ["/tasks", "taskId"],
      project: ["/tasks", "projectId"],
      contact: ["/contacts", "recordId"],
      contact_interaction: ["/interactions", "recordId"],
      company: ["/contacts", "recordId"],
      deal: ["/crm", "recordId"],
      table: ["/tables", "tableId"],
      table_row: ["/tables", "rowId"],
      calendar_event: ["/calendar", "eventId"],
      interface: ["/interfaces", "interfaceId"],
      file: ["/files", "record"],
      file_folder: ["/files", "folderId"],
    } satisfies Record<ContextTargetType, [string, string]>;
    const [path, key] = routes[target.entityType];
    destination.pathname = path;
    if (target.entityType === "task" && target.location)
      destination.searchParams.set("projectId", target.location);
    if (target.entityType === "table_row" && target.location)
      destination.searchParams.set("tableId", target.location);
    if (target.entityType === "company" || target.entityType === "deal")
      destination.searchParams.set(
        "section",
        target.entityType === "company" ? "companies" : "deals",
      );
    destination.searchParams.set(key, target.entityId);
  }
  return destination.href;
}

function alertTitle(row: NoticeRow, count: number, hidden: boolean) {
  if (count > 1)
    return hidden
      ? `${count} new notifications`
      : `${count} new in ${row.sourceName ?? "Substrate"}`;
  if (row.kind === "assignment")
    return hidden
      ? "Record assigned to you"
      : `${row.entityType ? recordTypes[row.entityType].label : "Record"} assigned: ${row.title}`;
  if (hidden || !row.sourceName) return row.title;
  return `${row.title} in ${row.sourceName}`;
}

const hiddenAgentTitles: Record<AgentAlert["kind"], string> = {
  question: "An agent has a question",
  approval: "An agent needs your approval",
  recovery: "An agent needs you",
  routine: "A routine needs your approval",
};

/** An agent alert's title and body. The preview setting decides how much the alert shows. */
export function agentAlertText(
  row: Pick<AgentAlert, "kind" | "title" | "body">,
  preview: NotificationPreview,
) {
  if (preview === "hidden")
    return { title: hiddenAgentTitles[row.kind], body: "Open Substrate to see it." };
  if (preview === "sender") return { title: row.title, body: "Open Substrate to see it." };
  return { title: row.title, body: row.body };
}

/** The alert's title and body. The preview setting decides how much the alert shows. */
export function alertText(row: NoticeRow, count: number, preview: NotificationPreview) {
  const title = alertTitle(row, count, preview === "hidden");
  if (preview === "hidden") return { title, body: "Open Substrate to see it." };
  const sender = row.actorName ?? "Someone";
  if (preview === "sender" || !row.excerpt) return { title, body: `From ${sender}` };
  return { title, body: `${sender}: ${row.excerpt}` };
}
