import { normalizeObjectPatch } from "../../objects";
import { contactInteractions } from "./interactions.schema";
import {
  interactionActivityProjection,
  interactionObject,
  interactionRecordProjection,
} from "./objects";
import { expect, test } from "bun:test";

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
  expect(projection.summary).toBe(contactInteractions.summary);
  expect(projection.occurredAt).toBe(contactInteractions.occurredAt);
  expect(projection.sourceKey).toBe(contactInteractions.sourceKey);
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
