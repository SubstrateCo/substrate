import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { CrmExport } from "@substrate/contracts/crm/export";

import { linkOptions } from "@tanstack/react-router";

import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";

export function workLink(organizationId: string, projectEntityId: string, taskEntityId?: string) {
  return linkOptions({
    to: "/tasks",
    search: { workspaceId: organizationId, projectId: projectEntityId, taskId: taskEntityId },
  });
}
export function linkedWorkLink(
  organizationId: string,
  link: {
    projectEntityId: string | null;
    contactEntityId?: string | null;
    entityType: ContextTargetType;
    entityId: string;
    date?: string;
  },
) {
  if (link.entityType === "account") return crmLink(organizationId, "accounts", link.entityId);
  if (link.entityType === "table") return tableLink(organizationId, link.entityId);
  if (link.entityType === "table_row") return tableLink(organizationId, undefined, link.entityId);
  if (link.entityType === "deal") return crmLink(organizationId, "deals", link.entityId);
  if (link.entityType === "contact") return contactLink(organizationId, link.entityId);
  if (link.entityType === "contact_interaction")
    return link.contactEntityId
      ? contactLink(organizationId, link.contactEntityId)
      : interactionLink(organizationId, link.entityId);
  if (link.entityType === "calendar_event")
    return calendarLink(organizationId, link.entityId, link.date);
  return workLink(
    organizationId,
    link.projectEntityId ?? link.entityId,
    link.entityType === "task" ? link.entityId : undefined,
  );
}
export type MessageSource = { type: "deal" | "account" | "contact"; entityId: string };

export function messageLink(
  organizationId: string,
  conversationId: string,
  messageId?: string,
  source?: MessageSource,
) {
  return linkOptions({
    to: "/messages",
    search: {
      workspaceId: organizationId,
      conversationId,
      messageId,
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
    section?: "routines";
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
  | ReturnType<typeof tableLink>
  | ReturnType<typeof interfaceLink>
  | ReturnType<typeof taskLink>
  | ReturnType<typeof calendarLink>
  | ReturnType<typeof crmLink>
  | ReturnType<typeof contactLink>
  | ReturnType<typeof workLink>
  | ReturnType<typeof messageLink>
  | ReturnType<typeof agentLink>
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

/** Opens a task when its project is unknown; the tasks page finds the project. */
export function taskLink(organizationId: string, taskId: string) {
  return linkOptions({ to: "/tasks", search: { workspaceId: organizationId, taskId } });
}

export function crmLink(organizationId: string, section: "accounts" | "deals", recordId?: string) {
  return linkOptions({ to: "/crm", search: { workspaceId: organizationId, section, recordId } });
}

export function contactLink(organizationId: string, recordId?: string) {
  return linkOptions({ to: "/contacts", search: { workspaceId: organizationId, recordId } });
}

export function recordLink(organizationId: string, kind: CrmExport["kind"], recordId?: string) {
  return kind === "contacts"
    ? contactLink(organizationId, recordId)
    : crmLink(organizationId, kind, recordId);
}
