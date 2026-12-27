import { fieldAvailabilityRequest, fieldManagementMutation } from "./availability.ts";
import { expect, test } from "bun:test";

test("field discovery accepts project scope only for tasks and normalizes its identity", () => {
  const projectEntityId = "abcdefab-0000-4000-8000-000000000001";
  const input = { organizationId: "org", objectKey: "task", projectEntityId } as const;
  expect(
    fieldAvailabilityRequest.parse({ ...input, projectEntityId: projectEntityId.toUpperCase() }),
  ).toEqual(input);
  for (const change of [
    { objectKey: "company" },
    { projectEntityId: "invalid" },
    { action: "retire" },
    { objectKey: "calendar", projectEntityId: undefined },
  ])
    expect(fieldAvailabilityRequest.safeParse({ ...input, ...change }).success).toBe(false);
});

test("field management rejects unsupported commands, revisions and caller-supplied authority", () => {
  const input = {
    organizationId: "org",
    objectKey: "task",
    fieldId: "priority",
    action: "retire",
    expectedSchemaVersion: 0,
  } as const;
  expect(fieldManagementMutation.parse(input)).toEqual(input);
  for (const change of [
    { action: "delete" },
    { expectedSchemaVersion: -1 },
    { owner: "workspace" },
    { actorEntityId: crypto.randomUUID() },
    { objectKey: "company", projectEntityId: crypto.randomUUID() },
  ])
    expect(fieldManagementMutation.safeParse({ ...input, ...change }).success).toBe(false);
});
