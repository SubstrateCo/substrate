import type { RecordAspect } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import type { QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";

type RecordKeys = {
  list: (organizationId: string, location?: string | null) => QueryKey;
  detail: (organizationId: string, entityId: string, location?: string | null) => QueryKey;
};

const fileKeys = {
  list: (org: string) => queryKeys.fileLibraryList(org),
  detail: queryKeys.fileLibraryRecord,
};

/** Reads and realtime hints share the same list prefixes and detail keys. */
export const recordKeys = {
  channel: {
    list: queryKeys.conversations,
    detail: (org, id) => queryKeys.conversationList(org, id),
  },
  task: {
    list: (org, project) => (project ? queryKeys.project(org, project) : queryKeys.tasks(org)),
    detail: (org, id, project) =>
      project ? queryKeys.project(org, project) : queryKeys.taskLocation(org, id),
  },
  project: { list: queryKeys.projects, detail: queryKeys.project },
  contact: {
    list: (org) => [...queryKeys.contacts(org), "list"],
    detail: (org, id) => [...queryKeys.contacts(org), "record", id],
  },
  company: {
    list: (org) => [...queryKeys.contacts(org), "companies"],
    detail: (org, id) => [...queryKeys.contacts(org), "company", id],
  },
  table: {
    list: (org) => [...queryKeys.tables(org), "list"],
    detail: (org, id?: string) => [...queryKeys.tables(org), "table", id],
  },
  table_row: {
    list: (org, tableId) => [...queryKeys.tables(org), "rows", ...(tableId ? [{ tableId }] : [])],
    detail: (org, id?: string) => [...queryKeys.tables(org), "row", id],
  },
  interface: {
    list: (org) => [...queryKeys.interfaces(org), "list"] as const,
    detail: (org, id) => [...queryKeys.interfaces(org), "interface", id] as const,
  },
  file: fileKeys,
  file_folder: fileKeys,
  calendar: { list: queryKeys.calendarEvents, detail: queryKeys.calendarSettings },
  calendar_event: { list: queryKeys.calendarEvents, detail: queryKeys.calendarEvent },
  actor: {
    list: (org) => [...queryKeys.organization(org), "actors"],
    detail: (org, id) => [...queryKeys.organization(org), "actor", id],
  },
} satisfies Record<EntityType, RecordKeys>;

export function recordListKey(
  organizationId: string,
  entityType: EntityType,
  location?: string | null,
): QueryKey {
  return recordKeys[entityType].list(organizationId, location);
}

export function recordAspectKey(
  organizationId: string,
  entityType: EntityType,
  entityId: string,
  aspect: RecordAspect,
  location?: string | null,
): QueryKey {
  switch (aspect) {
    case "detail":
    case "count":
      return recordKeys[entityType].detail(organizationId, entityId, location);
    case "related":
      return queryKeys.related(organizationId, entityId);
    case "activity":
      return queryKeys.activity(organizationId, entityId);
    case "discussion":
      return queryKeys.recordDiscussion(organizationId, entityId);
    case "attachments":
      return queryKeys.recordAttachments(organizationId, entityId);
    case "rows":
      return [...queryKeys.tables(organizationId), "rows", { tableId: entityId }];
  }
}
