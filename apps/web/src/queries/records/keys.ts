import type { RecordAspect } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import type { QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";

export function recordListKey(
  organizationId: string,
  entityType: EntityType,
  location?: string | null,
): QueryKey {
  switch (entityType) {
    case "channel":
      return queryKeys.conversations(organizationId);
    case "task":
      return location
        ? queryKeys.project(organizationId, location)
        : queryKeys.tasks(organizationId);
    case "project":
      return queryKeys.projects(organizationId);
    case "contact":
      return [...queryKeys.contacts(organizationId), "list"];
    case "contact_interaction":
      return queryKeys.contactInteractions(organizationId);
    case "company":
      return [...queryKeys.contacts(organizationId), "companies"];
    case "deal":
      return [...queryKeys.crm(organizationId), "deals", "list"];
    case "table":
      return [...queryKeys.tables(organizationId), "list"];
    case "table_row":
      return [
        ...queryKeys.tables(organizationId),
        "rows",
        ...(location ? [{ tableId: location }] : []),
      ];
    case "interface":
      return [...queryKeys.interfaces(organizationId), "list"];
    case "file":
    case "file_folder":
      return [...queryKeys.fileLibrary(organizationId), "list"];
    case "calendar":
    case "calendar_event":
      return queryKeys.calendarEvents(organizationId);
    case "actor":
      return [...queryKeys.organization(organizationId), "actors"];
  }
}

/** Existing detail keys, gathered here so record hints use the same keys as their reads. */
function recordDetailKey(
  organizationId: string,
  entityType: EntityType,
  entityId: string,
  location?: string | null,
): QueryKey {
  switch (entityType) {
    case "channel":
      return queryKeys.conversationList(organizationId, entityId);
    case "task":
      return location
        ? queryKeys.project(organizationId, location)
        : queryKeys.taskLocation(organizationId, entityId);
    case "project":
      return queryKeys.project(organizationId, entityId);
    case "contact":
      return [...queryKeys.contacts(organizationId), "record", entityId];
    case "contact_interaction":
      return [...queryKeys.contactInteractions(organizationId), "record", entityId];
    case "company":
      return [...queryKeys.contacts(organizationId), "company", entityId];
    case "deal":
      return queryKeys.crmRecord(organizationId, "deals", entityId);
    case "calendar_event":
      return queryKeys.calendarEvent(organizationId, entityId);
    case "table":
      return [...queryKeys.tables(organizationId), "table", entityId];
    case "table_row":
      return [...queryKeys.tables(organizationId), "row", entityId];
    case "interface":
      return [...queryKeys.interfaces(organizationId), "interface", entityId];
    case "file":
    case "file_folder":
      return [...queryKeys.fileLibrary(organizationId), "record", entityId];
    case "calendar":
      return queryKeys.calendarSettings(organizationId);
    case "actor":
      return [...queryKeys.organization(organizationId), "actor", entityId];
  }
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
      return recordDetailKey(organizationId, entityType, entityId, location);
    case "related":
      return queryKeys.related(organizationId, entityId);
    case "activity":
      return queryKeys.activity(organizationId, entityId);
    case "discussion":
      return queryKeys.recordDiscussion(organizationId, entityId);
    case "attachments":
      return queryKeys.recordAttachments(organizationId, entityId);
    // A table's rows pages; record targets add its open rows.
    case "rows":
      return [...queryKeys.tables(organizationId), "rows", { tableId: entityId }];
    // The row count shows in the table's detail; record targets add the table list.
    case "count":
      return recordDetailKey(organizationId, entityType, entityId, location);
  }
}
