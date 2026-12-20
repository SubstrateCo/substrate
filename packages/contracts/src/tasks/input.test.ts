import { tasksWrite } from "./input.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";
const updateTask = {
  organizationId: "org",
  projectEntityId: id,
  taskEntityId: id,
  action: "updateTask",
};

test("a task update changes at least one task field", () => {
  expect(tasksWrite.safeParse({ ...updateTask, status: "completed" }).success).toBe(true);
  expect(tasksWrite.safeParse(updateTask).success).toBe(false);
});

test("task writes retain variant and scalar extension patches", () => {
  const variant = { variantId: id, expectedRevision: 1, expectedVersion: 0 };
  const extensions = { expectedSchemaVersion: 1, expectedVersion: 0, set: { [id]: "value" } };
  for (const input of [
    { ...updateTask, variant },
    { ...updateTask, extensions },
    {
      organizationId: "org",
      projectEntityId: id,
      action: "createTask",
      title: "Configured",
      variant,
      extensions,
    },
  ]) {
    expect(tasksWrite.parse(input)).toMatchObject(input);
  }
  expect(
    tasksWrite.safeParse({ ...updateTask, variant: { ...variant, expectedRevision: -1 } }).success,
  ).toBe(false);
  expect(
    tasksWrite.safeParse({ ...updateTask, extensions: { ...extensions, expectedVersion: -1 } })
      .success,
  ).toBe(false);
});
