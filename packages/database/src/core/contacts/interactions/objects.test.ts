import { normalizeObjectPatch } from "../../objects";
import { workspaceSchemaName } from "../../objects/storage/names";
import {
  interactionActivityProjection,
  interactionObject,
  interactionRecordProjection,
} from "./objects";
import { expect, test } from "bun:test";
import { getTableUniqueName } from "drizzle-orm";

test("record projection retains the native record shape without adding participant or header fields", () => {
  const projection = interactionRecordProjection("org");
  expect(Object.keys(projection)).toEqual([
    "entityId",
    "organizationId",
    "entityType",
    "kind",
    "occurredAt",
    "endedAt",
    "summary",
    "origin",
    "sourceKey",
    "createdByActorEntityId",
  ]);
  const schema = workspaceSchemaName({ organizationId: "org" });
  for (const column of Object.values(projection)) {
    expect(getTableUniqueName(column.table)).toBe(`${schema}.contact_interactions`);
  }
  expect(projection.summary.name).toBe("summary");
  expect(projection.occurredAt.name).toBe("occurred_at");
  expect(projection.sourceKey.name).toBe("source_key");
  expect(Object.keys(interactionActivityProjection("org"))).toEqual([
    "organizationId",
    "entityId",
    "kind",
    "origin",
    "occurredAt",
    "endedAt",
  ]);
});

test("native identity and provenance remain read-only even for manual interactions", () => {
  const definition = interactionObject("org", "manual");
  expect(definition.fields.createdByActorEntityId.reference).toEqual({
    target: { type: "entities", types: ["actor"] },
    inverse: "contact_interaction",
  });
  for (const key of [
    "entityId",
    "organizationId",
    "entityType",
    "origin",
    "sourceKey",
    "createdByActorEntityId",
  ])
    expect(() => normalizeObjectPatch(definition, { [key]: "replacement" })).toThrow();
});
