import type { ActivityAction } from "@substrate/contracts/activity";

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
// crm/deals/deals.ts and crm/access/ownership.ts use these historical audit names.
const dealFields = new Map([
  ["company", "companyEntityId"],
  ["contacts", "contactEntityIds"],
  ["stage", "stageId"],
  ["owner", "ownerActorEntityId"],
]);

/** Extension UUIDs pass through; native aliases follow writers, not UI labels. */
function objectActivityFieldId(type: ObjectActivity["entityType"], field: string) {
  if (type === "file" || type === "file_folder") return fileFields.get(field) ?? field;
  if (type === "deal") return dealFields.get(field) ?? field;
  return field;
}

const taskActionFields: Partial<Record<ActivityAction, string>> = {
  status_changed: "status",
  assignee_changed: "assigneeActorEntityId",
  parent_changed: "parentTaskEntityId",
  project_changed: "projectEntityId",
};

function nativeActionField(event: ObjectActivity) {
  // tasks/lifecycle/changes.ts emits field actions without an audit patch.
  if (event.entityType === "task") return taskActionFields[event.action];
  if (event.entityType === "deal" && event.action === "owner_changed") return "ownerActorEntityId";
  return undefined;
}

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
    const values = objectEventAudit.safeParse(event.changes);
    if (!values.success && !event.variantChange) return null;
    const before = values.success ? (values.data.before ?? {}) : {};
    const after = values.success ? (values.data.after ?? {}) : {};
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
  // A row's overlapping lifecycle audit must not create a second object event.
  if (event.entityType === "table_row" || historical.group === null) return null;
  const values = objectEventAudit.safeParse(event.changes);
  const before = normalizeValues(event, values.success ? (values.data.before ?? {}) : {});
  const after = normalizeValues(event, values.success ? (values.data.after ?? {}) : {});
  for (const change of event.objectChanges ?? []) {
    before[change.fieldId] = change.before;
    after[change.fieldId] = change.after;
  }
  const named = nativeActionField(event);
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
    objectActivityHistory(event).group !== "content"
  )
    return null;
  return normalizeObjectEvent(event);
}
