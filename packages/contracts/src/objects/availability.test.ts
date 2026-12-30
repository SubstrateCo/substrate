import {
  fieldAvailabilityRequest,
  fieldManagementMutation,
  fieldManagementRequest,
  readFieldChange,
} from "./availability.ts";
import { changeObjectFieldAvailabilityInput } from "./fields.ts";
import { expect, spyOn, test } from "bun:test";

test("a field change keeps workspace scope separate and validates direct callers", () => {
  const projectEntityId = "abcdefab-0000-4000-8000-000000000001";
  const input = {
    objectKey: "task",
    projectEntityId: projectEntityId.toUpperCase(),
    fieldId: "priority",
    action: "retire",
    expectedSchemaVersion: 0,
  } as const;
  const request = fieldManagementRequest.parse({ organizationId: "org", ...input });
  expect(request.organizationId).toBe("org");
  using parse = spyOn(changeObjectFieldAvailabilityInput, "safeParse");
  expect(readFieldChange(request.change)).toEqual({ ...input, projectEntityId });
  expect(parse).not.toHaveBeenCalled();
  expect(readFieldChange(request.change)).toBeUndefined();
  expect(readFieldChange({ ...input, objectKey: "company" })).toBeUndefined();
  expect(parse).toHaveBeenCalledTimes(1);
});

test("field discovery accepts project scope only for tasks and normalizes its identity", () => {
  const projectEntityId = "abcdefab-0000-4000-8000-000000000001";
  const input = { organizationId: "org", objectKey: "task", projectEntityId } as const;
  expect(
    fieldAvailabilityRequest.parse({ ...input, projectEntityId: projectEntityId.toUpperCase() }),
  ).toEqual(input);
  for (const change of [
    { objectKey: "company" },
    { action: "retire" },
    { objectKey: "calendar", projectEntityId: undefined },
  ])
    expect(fieldAvailabilityRequest.safeParse({ ...input, ...change }).success).toBe(false);
});

test("field management rejects unsupported commands, revisions and caller-supplied authority", () => {
  const input = fieldManagementMutation.parse({
    organizationId: "org",
    objectKey: "task",
    fieldId: "priority",
    action: "retire",
    expectedSchemaVersion: 0,
  });
  for (const change of [
    { action: "delete" },
    { expectedSchemaVersion: -1 },
    { owner: "workspace" },
    { actorEntityId: crypto.randomUUID() },
    { objectKey: "company", projectEntityId: crypto.randomUUID() },
  ])
    expect(fieldManagementMutation.safeParse({ ...input, ...change }).success).toBe(false);
});
