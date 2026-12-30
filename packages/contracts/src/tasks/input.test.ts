import { tasksWrite } from "./input.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";
const updateTask = {
  organizationId: "org",
  projectEntityId: id,
  taskEntityId: id,
  action: "updateTask",
};

test("project creation rejects label catalogs and unsupported audiences", () => {
  const create = { action: "createProject", organizationId: "org", name: "Launch" } as const;
  expect(tasksWrite.parse(create)).not.toHaveProperty("audience");
  expect(tasksWrite.safeParse({ ...create, taskLabels: [] }).success).toBe(false);
  for (const audience of [null, "public", "owner", "workspace_owner"])
    expect(tasksWrite.safeParse({ ...create, audience }).success).toBe(false);
});

test("project edits require a name or description and reject label changes", () => {
  const update = { action: "updateProject", organizationId: "org", projectEntityId: id } as const;
  expect(tasksWrite.safeParse({ ...update, description: "" }).success).toBe(true);
  for (const patch of [
    {},
    { name: " " },
    { description: null },
    { name: "Launch", taskLabels: [] },
    { name: "Launch", taskLabelChanges: { remove: [id] } },
    { name: "Launch", audience: "workspace_edit" },
  ])
    expect(tasksWrite.safeParse({ ...update, ...patch }).success).toBe(false);
});

test("a task update requires at least one valid task field", () => {
  expect(tasksWrite.safeParse({ ...updateTask, status: "completed" }).success).toBe(true);
  expect(tasksWrite.safeParse({ ...updateTask, status: "blocked" }).success).toBe(false);
  expect(tasksWrite.safeParse(updateTask).success).toBe(false);
  const variant = { variantId: id, expectedRevision: 1, expectedVersion: 0 };
  const extensions = { expectedSchemaVersion: 1, expectedVersion: 0, set: { [id]: "value" } };
  expect(tasksWrite.safeParse({ ...updateTask, variant }).success).toBe(true);
  expect(tasksWrite.safeParse({ ...updateTask, extensions }).success).toBe(true);
});
