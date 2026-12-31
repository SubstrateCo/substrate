import {
  fieldAvailabilityRequest,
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

test("field discovery accepts project scope only for tasks", () => {
  const projectEntityId = "abcdefab-0000-4000-8000-000000000001";
  const input = { organizationId: "org", objectKey: "task", projectEntityId } as const;
  expect(fieldAvailabilityRequest.safeParse(input).success).toBe(true);
  expect(fieldAvailabilityRequest.safeParse({ ...input, objectKey: "company" }).success).toBe(
    false,
  );
});
