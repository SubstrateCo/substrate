import { patchRelationsInput } from "./relations.ts";
import { expect, test } from "bun:test";

test("relation patches reject duplicate identities, ambiguous clears and mismatched expectations", () => {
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
    { clear: [field], expectedValues: {} },
    { clear: [field], expectedValues: { [field]: [], [crypto.randomUUID()]: [] } },
    { clear: [field], expectedValues: { [field]: [target, target.toUpperCase()] } },
    { set: { [field]: [target] }, clear: [field] },
    { set: { [field]: [target, target.toUpperCase()] } },
    { clear: [field, field] },
  ])
    expect(patchRelationsInput.safeParse({ ...base, ...patch }).success).toBe(false);
});
