import type { ObjectActivity } from "../../../core/objects/events";
import { normalizeObjectEvent, objectCandidate } from "./normalize";
import { expect, test } from "bun:test";

function activity(input: Partial<ObjectActivity> = {}): ObjectActivity {
  return {
    id: crypto.randomUUID(),
    entityId: crypto.randomUUID(),
    entityType: "task",
    accessEntityId: crypto.randomUUID(),
    responsibleActorEntityId: null,
    action: "updated",
    changedFields: [],
    ...input,
  };
}

test("Files expose stable name and folder IDs without changing historical filters", () => {
  for (const entityType of ["file", "file_folder"] as const) {
    const event = activity({ entityType, changedFields: ["title", "folder"] });
    expect(objectCandidate(event)).toMatchObject({
      activityId: event.id,
      definitionId: entityType,
      changedFieldIds: ["name", "parentFolderId"],
      before: {},
      after: {},
      historical: { action: "updated", group: "content", changedFields: ["title", "folder"] },
    });
    expect(event.changedFields).toEqual(["title", "folder"]);
  }
});

test("CRM relation and transition aliases use the IDs exposed by dealObject", () => {
  const event = activity({
    entityType: "deal",
    action: "stage_changed",
    changedFields: ["stage", "outcome"],
  });
  expect(normalizeObjectEvent(event)).toMatchObject({
    changedFieldIds: ["stageId", "outcome"],
    historical: { group: "progress", changedFields: ["stage", "outcome"] },
  });
  // Normalizing a transition must not silently authorize it for content-only bindings.
  expect(objectCandidate(event)).toBeNull();
  expect(
    normalizeObjectEvent(
      activity({
        entityType: "deal",
        changedFields: ["company", "contacts", "owner"],
        changes: { before: { company: null }, after: { company: "Acme" } },
      }),
    ),
  ).toMatchObject({
    changedFieldIds: ["companyEntityId", "contactEntityIds", "ownerActorEntityId"],
    before: { companyEntityId: null },
    after: { companyEntityId: "Acme" },
  });
  expect(
    normalizeObjectEvent(activity({ entityType: "deal", action: "owner_changed" })),
  ).toMatchObject({ changedFieldIds: ["ownerActorEntityId"] });
});

test("task field actions normalize without inventing audit values or broader coverage", () => {
  const fields = [
    ["title_changed", "title"],
    ["description_changed", "description"],
    ["priority_changed", "priority"],
    ["due_date_changed", "dueDate"],
    ["status_changed", "status"],
    ["assignee_changed", "assigneeActorEntityId"],
    ["parent_changed", "parentTaskEntityId"],
    ["project_changed", "projectEntityId"],
  ] as const;
  for (const [action, field] of fields) {
    const event = activity({ action });
    expect(normalizeObjectEvent(event)).toMatchObject({
      changedFieldIds: [field],
      before: {},
      after: {},
    });
    if (
      ["status_changed", "assignee_changed", "parent_changed", "project_changed"].includes(action)
    )
      expect(objectCandidate(event)).toBeNull();
  }
  expect(objectCandidate(activity({ action: "due_date_changed" }))).toMatchObject({
    historical: { action: "due_date_changed", group: "content", changedFields: ["dueDate"] },
  });
});

test("sparse extension audits preserve clears, revisions and original receipt IDs", () => {
  const field = crypto.randomUUID();
  const event = activity({
    schemaRevision: 7,
    changes: { before: { [field]: "Ready" }, after: { [field]: null } },
  });
  expect(objectCandidate(event)).toMatchObject({
    activityId: event.id,
    schemaRevision: 7,
    entityId: event.entityId,
    changedFieldIds: [field],
    before: { [field]: "Ready" },
    after: { [field]: null },
    historical: { changedFields: [] },
  });
  expect(objectCandidate({ ...event, changes: { before: {}, after: {} } })).toBeNull();
  expect(
    objectCandidate({ ...event, changes: { before: { [field]: null }, after: {} } }),
  ).toBeNull();
});

test("table audits retain row subject, table lineage and one audit identity", () => {
  const field = crypto.randomUUID();
  const row = crypto.randomUUID();
  for (const action of ["row_created", "row_updated"] as const) {
    const event = activity({
      entityType: "table",
      action,
      relatedEntityId: row,
      schemaRevision: 4,
      changes: { before: null, after: { [field]: "Review" } },
    });
    expect(objectCandidate(event)).toMatchObject({
      activityId: event.id,
      entityId: row,
      entityType: "table_row",
      accessEntityId: event.entityId,
      definitionId: event.entityId,
      schemaRevision: 4,
      changedFieldIds: [field],
    });
    expect(objectCandidate({ ...event, schemaRevision: null })).toBeNull();
    expect(objectCandidate({ ...event, relatedEntityId: null })).toBeNull();
    expect(objectCandidate({ ...event, changes: { before: {}, after: {} } })).toBeNull();
    expect(objectCandidate({ ...event, changes: { before: "invalid", after: {} } })).toBeNull();
    expect(
      objectCandidate({ ...event, entityType: "table_row", entityId: row, action: "created" }),
    ).toBeNull();
  }
});

test("private native scalar patches preserve aliases, revisions and historical names without mutating audits", () => {
  const event = activity({
    entityType: "file",
    changedFields: ["title"],
    schemaRevision: 8,
    objectChanges: [{ fieldId: "name", before: "Draft", after: "Review" }],
  });
  expect(objectCandidate(event)).toMatchObject({
    schemaRevision: 8,
    changedFieldIds: ["name"],
    before: { name: "Draft" },
    after: { name: "Review" },
    historical: { changedFields: ["title"] },
  });
  expect(event.changes).toBeUndefined();
  expect(event.changedFields).toEqual(["title"]);
  expect(
    objectCandidate(
      activity({
        action: "status_changed",
        objectChanges: [{ fieldId: "title", before: "Draft", after: "Review" }],
      }),
    ),
  ).toBeNull();
});

test("only explicit private variants normalize empty updates, creation and progress with their original identity", () => {
  const scopeId = crypto.randomUUID();
  const variantId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  for (const action of ["created", "updated", "status_changed"] as const) {
    const event = activity({
      action,
      accessEntityId: scopeId,
      objectOnly: true,
      variantChange: {
        objectKey: "task",
        scopeId,
        revision: 2,
        after: { variantId, stateId, revision: 2, version: 0 },
      },
    });
    expect(objectCandidate(event)).toMatchObject({
      activityId: event.id,
      entityId: event.entityId,
      variantChange: event.variantChange,
      historical: { action },
    });
    expect(event.changes).toBeUndefined();
  }
});

test("variant-only table edits keep the canonical table audit and do not duplicate the row lifecycle audit", () => {
  const scopeId = crypto.randomUUID();
  const row = crypto.randomUUID();
  const event = activity({
    entityType: "table",
    entityId: scopeId,
    relatedEntityId: row,
    action: "row_updated",
    schemaRevision: 3,
    changes: { before: {}, after: {} },
    variantChange: {
      objectKey: "table_row",
      scopeId,
      revision: 1,
      after: {
        variantId: crypto.randomUUID(),
        stateId: crypto.randomUUID(),
        revision: 1,
        version: 1,
      },
    },
  });
  expect(objectCandidate(event)).toMatchObject({
    activityId: event.id,
    definitionId: scopeId,
    entityId: row,
    entityType: "table_row",
    changedFieldIds: [],
    variantChange: event.variantChange,
  });
  expect(
    objectCandidate({ ...event, entityType: "table_row", entityId: row, action: "created" }),
  ).toBeNull();
});
