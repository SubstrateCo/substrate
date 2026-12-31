import { tasksWrite } from "./input.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";
const updateTask = {
  organizationId: "org",
  projectEntityId: id,
  taskEntityId: id,
  action: "updateTask",
};

test("project edits require a name or description", () => {
  const update = { action: "updateProject", organizationId: "org", projectEntityId: id } as const;
  expect(tasksWrite.safeParse({ ...update, description: "" }).success).toBe(true);
  expect(tasksWrite.safeParse(update).success).toBe(false);
});

test("a task update requires at least one valid task field", () => {
  expect(tasksWrite.safeParse({ ...updateTask, status: "completed" }).success).toBe(true);
  expect(tasksWrite.safeParse(updateTask).success).toBe(false);
  const variant = { variantId: id, expectedRevision: 1, expectedVersion: 0 };
  const extensions = { expectedSchemaVersion: 1, expectedVersion: 0, set: { [id]: "value" } };
  expect(tasksWrite.safeParse({ ...updateTask, variant }).success).toBe(true);
  expect(tasksWrite.safeParse({ ...updateTask, extensions }).success).toBe(true);
});
