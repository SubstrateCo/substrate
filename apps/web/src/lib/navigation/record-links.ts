import type { ContactFromMessage } from "@substrate/contracts/contacts/from-message";
import type { ContactsExport } from "@substrate/contracts/contacts/records";
import type { ContextEntityType } from "@substrate/contracts/context/input";

import { linkOptions } from "@tanstack/react-router";

import type { AgentSection, AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";

export function workLink(organizationId: string, projectEntityId: string, taskEntityId?: string) {
  return linkOptions({
    to: "/tasks",
    search: { workspaceId: organizationId, projectId: projectEntityId, taskId: taskEntityId },
  });
}
/** A record to open. */
export type RecordTarget = {
  entityType: ContextEntityType;
  entityId: string;
  location?: string | null;
};

const recordDestinations = {
  project: "project",
  file_folder: "folder",
  table: "table",
  interface: "interface",
  table_row: "record",
  task: "record",
  contact: "record",
  company: "record",
  calendar_event: "record",
  file: "record",
} as const satisfies Record<ContextEntityType, string>;

/** The page that opens a record of any context type. */
export function recordLink(organizationId: string, record: RecordTarget): RecordLink {
  switch (recordDestinations[record.entityType]) {
    case "project":
      return workLink(organizationId, record.entityId);
    case "folder":
      return filesLink(organizationId, record.entityId);
    case "table":
      return tableLink(organizationId, record.entityId);
    case "interface":
      return interfaceLink(organizationId, record.entityId);
    case "record":
      return recordOverlayLink(organizationId, record.entityId);
  }
}

/** Match the actual destination: a project's app, or the resolver-backed record sheet. */
export function recordIntent(organizationId: string, record: RecordTarget) {
  const kind = recordDestinations[record.entityType];
  return kind === "folder" || kind === "table" || kind === "interface"
    ? undefined
    : { organizationId, kind, id: record.entityId };
}

/** Open a temporary record without losing the current app's location or filters. */
function recordOverlayLink(organizationId: string, entityId: string) {
  return linkOptions({
    to: ".",
    search: (previous) => ({
      ...previous,
      workspaceId: organizationId,
      record: entityId,
      contactId: undefined,
    }),
    resetScroll: false,
  });
}
export type MessageSource = { type: ContactFromMessage["kind"]; entityId: string };

export function messageLink(
  organizationId: string,
  conversationId: string,
  messageId?: string,
  source?: MessageSource,
  messageView?: "auto",
) {
  return linkOptions({
    to: "/messages",
    search: {
      workspaceId: organizationId,
      conversationId,
      messageId,
      ...(messageView && { messageView }),
      ...(source && { sourceType: source.type, sourceId: source.entityId }),
    },
  });
}

export function agentLink(
  organizationId: string,
  agentId?: string,
  target?: {
    view?: AgentView;
    settings?: AgentSettingsPage;
    turnId?: string;
    itemId?: string;
    attentionId?: string;
    messageId?: string;
    section?: AgentSection;
    agentFilter?: string;
    routineDraft?: string;
    routineId?: string;
    subscriptionId?: string;
  },
) {
  const { view, section, ...rest } = target ?? {};
  return linkOptions({
    to: "/agents",
    search: {
      workspaceId: organizationId,
      agentId,
      view: view === "messages" ? undefined : view,
      section,
      ...rest,
    },
  });
}

/** An external assistant's messages in the Agents app. */
export function assistantLink(
  organizationId: string,
  assistantId: string,
  target?: {
    view?: AgentView;
    settings?: AgentSettingsPage;
    messageId?: string;
    turnId?: string;
    subscriptionId?: string;
  },
) {
  return linkOptions({
    to: "/agents",
    search: { workspaceId: organizationId, assistantId, ...target },
  });
}

export function calendarLink(organizationId: string, eventId: string, date: string) {
  return linkOptions({
    to: "/calendar",
    search: { workspaceId: organizationId, eventId, date },
  });
}

export type RecordLink =
  | ReturnType<typeof recordOverlayLink>
  | ReturnType<typeof tableLink>
  | ReturnType<typeof interfaceLink>
  | ReturnType<typeof filesLink>
  | ReturnType<typeof taskLink>
  | ReturnType<typeof calendarLink>
  | ReturnType<typeof contactLink>
  | ReturnType<typeof companyLink>
  | ReturnType<typeof workLink>
  | ReturnType<typeof messageLink>
  | ReturnType<typeof agentLink>
  | ReturnType<typeof assistantLink>;

export function tableLink(organizationId: string, tableId?: string, rowId?: string) {
  return linkOptions({ to: "/tables", search: { workspaceId: organizationId, tableId, rowId } });
}

export function interfaceLink(organizationId: string, interfaceId?: string) {
  return linkOptions({ to: "/interfaces", search: { workspaceId: organizationId, interfaceId } });
}

export function filesLink(organizationId: string, folderId: string) {
  return linkOptions({ to: "/files", search: { workspaceId: organizationId, folderId } });
}

/** Opens a task when its project is unknown; the tasks page finds the project. */
export function taskLink(organizationId: string, taskId: string) {
  return linkOptions({ to: "/tasks", search: { workspaceId: organizationId, taskId } });
}

export function contactLink(organizationId: string, recordId: string) {
  return linkOptions({
    to: "/contacts",
    search: { workspaceId: organizationId, section: "people", recordId },
  });
}

export function companyLink(organizationId: string, recordId: string) {
  return linkOptions({
    to: "/contacts",
    search: { workspaceId: organizationId, section: "companies", recordId },
  });
}

/** A contact or company record. */
export function directoryLink(
  organizationId: string,
  kind: ContactsExport["kind"],
  recordId: string,
) {
  if (kind === "contacts") return contactLink(organizationId, recordId);
  return companyLink(organizationId, recordId);
}
