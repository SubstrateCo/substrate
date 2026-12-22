import type { ContextEntityType } from "@substrate/contracts/context/input";
import type { CrmExport, CrmRecordKind } from "@substrate/contracts/crm/input";

import { linkOptions } from "@tanstack/react-router";

import type { AgentSection, AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";

export function workLink(organizationId: string, projectEntityId: string, taskEntityId?: string) {
  return linkOptions({
    to: "/tasks",
    search: { workspaceId: organizationId, projectId: projectEntityId, taskId: taskEntityId },
  });
}
/**
 * A record to open. `location` is the container of a child record, such as a task's project or a
 * row's table, when the caller knows it. `date` is a calendar event's day.
 */
export type RecordTarget = {
  entityType: ContextEntityType;
  entityId: string;
  location?: string | null;
  date?: string;
};

const recordLinks = {
  task: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  project: (organizationId, { entityId }) => workLink(organizationId, entityId),
  contact: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  contact_interaction: (organizationId, { entityId }) =>
    recordOverlayLink(organizationId, entityId),
  company: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  deal: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  table: (organizationId, { entityId }) => tableLink(organizationId, entityId),
  table_row: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  calendar_event: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  interface: (organizationId, { entityId }) => interfaceLink(organizationId, entityId),
  file: (organizationId, { entityId }) => recordOverlayLink(organizationId, entityId),
  file_folder: (organizationId, { entityId }) => filesLink(organizationId, entityId),
} satisfies Record<ContextEntityType, (organizationId: string, record: RecordTarget) => RecordLink>;

/** The page that opens a record of any context type. */
export function recordLink(organizationId: string, record: RecordTarget): RecordLink {
  return recordLinks[record.entityType](organizationId, record);
}

/** Match the actual destination: a project's app, or the resolver-backed record sheet. */
export function recordIntent(organizationId: string, record: RecordTarget) {
  if (record.entityType === "project")
    return { organizationId, kind: "project" as const, id: record.entityId };
  switch (record.entityType) {
    case "task":
    case "contact":
    case "company":
    case "deal":
    case "contact_interaction":
    case "calendar_event":
    case "file":
    case "table_row":
      return { organizationId, kind: "record" as const, id: record.entityId };
    case "file_folder":
    case "interface":
    case "table":
      return undefined;
  }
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
      interactionId: undefined,
    }),
    resetScroll: false,
  });
}
export type MessageSource = { type: CrmRecordKind; entityId: string };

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

export function calendarLink(organizationId: string, eventId?: string, date?: string) {
  return linkOptions({
    to: "/calendar",
    search: { workspaceId: organizationId, eventId, date },
  });
}

export function calendarSettingsLink(organizationId: string) {
  return linkOptions({
    to: "/calendar",
    search: { workspaceId: organizationId, section: "settings" },
  });
}

export type RecordLink =
  | ReturnType<typeof recordOverlayLink>
  | ReturnType<typeof tableLink>
  | ReturnType<typeof interfaceLink>
  | ReturnType<typeof filesLink>
  | ReturnType<typeof taskLink>
  | ReturnType<typeof calendarLink>
  | ReturnType<typeof crmLink>
  | ReturnType<typeof contactLink>
  | ReturnType<typeof companyLink>
  | ReturnType<typeof workLink>
  | ReturnType<typeof messageLink>
  | ReturnType<typeof agentLink>
  | ReturnType<typeof assistantLink>
  | ReturnType<typeof interactionLink>;

export function interactionLink(organizationId: string, recordId: string) {
  return linkOptions({ to: "/interactions", search: { workspaceId: organizationId, recordId } });
}

export function tableLink(organizationId: string, tableId?: string, rowId?: string) {
  return linkOptions({ to: "/tables", search: { workspaceId: organizationId, tableId, rowId } });
}

export function interfaceLink(organizationId: string, interfaceId?: string) {
  return linkOptions({ to: "/interfaces", search: { workspaceId: organizationId, interfaceId } });
}

export function filesLink(organizationId: string, folderId?: string) {
  return linkOptions({ to: "/files", search: { workspaceId: organizationId, folderId } });
}

/** Opens a task when its project is unknown; the tasks page finds the project. */
export function taskLink(organizationId: string, taskId: string) {
  return linkOptions({ to: "/tasks", search: { workspaceId: organizationId, taskId } });
}

export function crmLink(organizationId: string, section: "deals", recordId?: string) {
  return linkOptions({ to: "/crm", search: { workspaceId: organizationId, section, recordId } });
}

export function contactLink(organizationId: string, recordId?: string) {
  return linkOptions({
    to: "/contacts",
    search: { workspaceId: organizationId, section: "people", recordId },
  });
}

export function companyLink(organizationId: string, recordId?: string) {
  return linkOptions({
    to: "/contacts",
    search: { workspaceId: organizationId, section: "companies", recordId },
  });
}

/** A contact, company or deal list, or one record in it. */
export function directoryLink(organizationId: string, kind: CrmExport["kind"], recordId?: string) {
  if (kind === "contacts") return contactLink(organizationId, recordId);
  if (kind === "companies") return companyLink(organizationId, recordId);
  return crmLink(organizationId, kind, recordId);
}
