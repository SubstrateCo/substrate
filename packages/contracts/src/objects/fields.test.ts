import { changeObjectFieldAvailabilityInput, fieldDeletionPolicy } from "./fields.ts";
import { expect, test } from "bun:test";

test("an arbitrary primary ID applies only within the definition that declares it", () => {
  const id = crypto.randomUUID();
  expect(fieldDeletionPolicy({ primaryFieldId: id }, id)).toEqual({
    requiredForIdentity: true,
    canDelete: false,
  });
  expect(fieldDeletionPolicy({ primaryFieldId: crypto.randomUUID() }, id)).toEqual({
    requiredForIdentity: false,
    canDelete: false,
  });
});

test("field availability changes require a supported object, explicit action and revision", () => {
  const input = {
    objectKey: "task",
    fieldId: "priority",
    expectedSchemaVersion: 0,
    action: "retire",
  } as const;
  expect(changeObjectFieldAvailabilityInput.parse(input)).toEqual(input);
  for (const change of [
    { objectKey: "calendar" },
    { action: "delete" },
    { expectedSchemaVersion: undefined },
    { expectedSchemaVersion: -1 },
    { requiredForIdentity: false },
    { owner: "workspace" },
    { objectKey: "company", projectEntityId: crypto.randomUUID() },
  ]) {
    expect(changeObjectFieldAvailabilityInput.safeParse({ ...input, ...change }).success).toBe(
      false,
    );
  }
});
