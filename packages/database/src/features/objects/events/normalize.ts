import { activityEventGroup, type ActivityAction } from "@substrate/contracts/activity";

import {
  changedObjectEventFields,
  objectActivityHistory,
  objectEventAudit,
  type ObjectActivity,
  type ObjectEvent,
  type ObjectEventValues,
} from "../../../core/objects/events";

// files/library/library.ts writes title/folder; files/objects.ts exposes name/parentFolderId.
const fileFields = new Map([
  ["title", "name"],
  ["folder", "parentFolderId"],
]);

/** Extension UUIDs pass through; native aliases follow writers, not UI labels. */
function objectActivityFieldId(type: ObjectActivity["entityType"], field: string) {
  if (type === "file" || type === "file_folder") return fileFields.get(field) ?? field;
  return field;
}

const taskActionFields: Partial<Record<ActivityAction, string>> = {
  status_changed: "status",
  assignee_changed: "assigneeActorEntityId",
  parent_changed: "parentTaskEntityId",
  project_changed: "projectEntityId",
};

function normalizeValues(event: ObjectActivity, values: ObjectEventValues) {
  return Object.fromEntries(
    Object.entries(values).map(([id, value]) => [
      objectActivityFieldId(event.entityType, id),
      value,
    ]),
  );
}

/** Normalize committed audits only. Never read current values to invent an event's old state. */
export function normalizeObjectEvent(event: ObjectActivity): ObjectEvent | null {
  const historical = objectActivityHistory(event);
  if (event.entityType === "table") {
    if (
      (event.action !== "row_updated" && event.action !== "row_created") ||
      !event.relatedEntityId ||
      !event.schemaRevision
    )
      return null;
    const audit = objectEventAudit.safeParse(event.changes).data;
    if (!audit && !event.variantChange) return null;
    const before = audit?.before ?? {};
    const after = audit?.after ?? {};
    const changedFieldIds = changedObjectEventFields(before, after);
    if (!changedFieldIds.length && !event.variantChange) return null;
    return {
      activityId: event.id,
      definitionId: event.entityId,
      schemaRevision: event.schemaRevision,
      entityId: event.relatedEntityId,
      entityType: "table_row",
      accessEntityId: event.entityId,
      responsibleActorEntityId: null,
      changedFieldIds,
      before,
      after,
      historical,
      variantChange: event.variantChange,
    };
  }
  if (event.entityType === "table_row") return null;
  if (historical.group === null) return null;
  const audit = objectEventAudit.safeParse(event.changes).data;
  const before = normalizeValues(event, audit?.before ?? {});
  const after = normalizeValues(event, audit?.after ?? {});
  for (const change of event.objectChanges ?? []) {
    before[change.fieldId] = change.before;
    after[change.fieldId] = change.after;
  }
  // tasks/lifecycle/changes.ts emits field actions without an audit patch.
  const named = event.entityType === "task" ? taskActionFields[event.action] : undefined;
  const changedFieldIds = [
    ...new Set([
      ...historical.changedFields.map((id) => objectActivityFieldId(event.entityType, id)),
      ...changedObjectEventFields(before, after),
      ...(named ? [named] : []),
    ]),
  ];
  if (!changedFieldIds.length && !event.variantChange) return null;
  return {
    entityId: event.entityId,
    entityType: event.entityType,
    accessEntityId: event.accessEntityId,
    responsibleActorEntityId: event.responsibleActorEntityId,
    activityId: event.id,
    definitionId: event.entityType,
    schemaRevision: event.schemaRevision ?? 1,
    changedFieldIds,
    before,
    after,
    historical,
    variantChange: event.variantChange,
  };
}

/** Existing object bindings authorize content only; normalization does not expand that coverage. */
export function objectCandidate(event: ObjectActivity) {
  if (
    !event.variantChange &&
    event.entityType !== "table" &&
    activityEventGroup[event.action] !== "content"
  )
    return null;
  return normalizeObjectEvent(event);
}
