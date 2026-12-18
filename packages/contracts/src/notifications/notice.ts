import type { AgentAlert } from "../attention.ts";
import type { ContextEntityType } from "../context/input.ts";
import { isDirectConversation, type ConversationKind } from "../messaging/input.ts";
import { recordTypes } from "../records/registry.ts";
import type { NotificationKind } from "./alerts.ts";
import type { NotificationPreview } from "./preferences.ts";

/** The parts of a feed row that decide an operating system alert's text and click target. */
export interface NoticeRow {
  kind: NotificationKind;
  messageId: string | null;
  conversationId: string | null;
  entityId: string | null;
  entityType: ContextEntityType | null;
  location: string | null;
  title: string;
  actorName: string | null;
  excerpt: string | null;
  sourceName: string | null;
  sourceKind?: ConversationKind | "record";
}

export type NoticeTarget =
  | { kind: "message"; organizationId: string; conversationId: string; messageId: string }
  | {
      kind: "record";
      organizationId: string;
      entityType: ContextEntityType;
      entityId: string;
      location: string | null;
    }
  | { kind: "feed"; organizationId: string };

/** Where a click on the row's alert goes, or null when the row has nothing to open. */
export function noticeTarget(row: NoticeRow, organizationId: string): NoticeTarget | null {
  if (
    row.conversationId &&
    row.messageId &&
    ["message", "mention", "reply", "reaction"].includes(row.kind)
  )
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
    } satisfies Record<ContextEntityType, [string, string]>;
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

function compact(text: string, limit: number) {
  const chars = Array.from(text.trim().replace(/\s+/g, " "));
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("")}…` : chars.join("");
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
export function alertText(row: NoticeRow, preview: NotificationPreview) {
  const full = preview === "full";
  const sender = preview !== "hidden" && row.actorName ? compact(row.actorName, 48) : "";
  if (row.kind === "assignment") {
    const label = row.entityType ? recordTypes[row.entityType].label : "Record";
    const article = /^[aeiou]/i.test(label) ? "an" : "a";
    const title = sender
      ? `${sender} assigned you ${article} ${label.toLowerCase()}`
      : `${label} assigned to you`;
    return { title, body: full ? compact(row.title, 180) : "" };
  }
  const direct =
    row.sourceKind && row.sourceKind !== "record" && isDirectConversation(row.sourceKind);
  const discussion = row.sourceKind === "discussion";
  let source = full && !direct && row.sourceName ? compact(row.sourceName, 64) : "";
  if (source && row.sourceKind === "channel" && !source.startsWith("#")) source = `#${source}`;
  const place = source ? ` in ${source}` : "";
  let message = direct ? "New direct message" : `New message${place}`;
  if (sender) {
    if (source) message = `${sender} · ${source}`;
    else if (direct && full && row.excerpt?.trim()) message = sender;
    else message = `${sender} sent you a message`;
  }
  const titles = {
    message,
    mention: `${sender ? `${sender} mentioned you` : "You were mentioned"}${place}`,
    reply: discussion
      ? `${sender ? `${sender} commented` : "New comment"}${source ? ` on ${source}` : ""}`
      : `${sender ? `${sender} replied` : "New thread reply"}${place}`,
    update: sender ? `${sender} updated a record` : "Record updated",
    reaction: sender ? `${sender} reacted to your message` : "New reaction to your message",
    access_granted: "A resource was shared with you",
    access_changed: "Your resource access changed",
    access_removed: "Your resource access was removed",
    access_requested: "Someone requested access to a resource",
    access_denied: "Your access request was denied",
  };
  return { title: titles[row.kind], body: full ? compact(row.excerpt ?? "", 180) : "" };
}
