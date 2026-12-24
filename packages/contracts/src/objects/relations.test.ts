import { patchRelationsInput, relationField, searchRelationPeopleInput } from "./relations.ts";
import { expect, test } from "bun:test";

test("relation fields bind exactly one supported object and People cannot select an object", () => {
  const field = { id: crypto.randomUUID(), name: "Client", multiple: true };
  const record = { ...field, type: "record", targetObjectKey: "contact" } as const;
  expect(relationField.parse(record)).toEqual(record);
  for (const targetObjectKey of ["file", "actor", "table", ["contact", "company"], undefined])
    expect(relationField.safeParse({ ...record, targetObjectKey }).success).toBe(false);
  expect(relationField.safeParse({ ...record, type: "actor" }).success).toBe(false);
});

test("relation patches reject duplicate identities, ambiguous clears and oversized lists", () => {
  const field = crypto.randomUUID();
  const target = "abcdefab-0000-4000-8000-000000000001";
  const base = {
    entityId: crypto.randomUUID(),
    objectKey: "task",
    expectedSchemaVersion: 4,
    expectedVersion: 2,
    expectedValues: { [field]: [] },
  };
  expect(patchRelationsInput.safeParse({ ...base, clear: [field] }).success).toBe(true);
  for (const patch of [
    {},
    { clear: [field], expectedValues: undefined },
    { clear: [field], expectedValues: {} },
    { clear: [field], expectedValues: { [field]: [], [crypto.randomUUID()]: [] } },
    { clear: [field], expectedValues: { [field]: [target, target.toUpperCase()] } },
    { set: { [field]: [] } },
    { set: { [field]: [target] }, clear: [field] },
    { set: { [field]: [target, target.toUpperCase()] } },
    { set: { [field]: Array.from({ length: 101 }, () => crypto.randomUUID()) } },
    { clear: [field, field] },
  ])
    expect(patchRelationsInput.safeParse({ ...base, ...patch }).success).toBe(false);
});

test("people search accepts an empty query and caps the result size", () => {
  expect(searchRelationPeopleInput.parse({ query: "", limit: "50" })).toEqual({
    query: "",
    limit: 50,
  });
  for (const limit of ["0", "1.5", "51"])
    expect(searchRelationPeopleInput.safeParse({ query: "", limit }).success).toBe(false);
});
