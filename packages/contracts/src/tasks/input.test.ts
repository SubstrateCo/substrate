import { tasksWrite } from "./input.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";
const updateTask = {
  organizationId: "org",
  projectEntityId: id,
  taskEntityId: id,
  action: "updateTask",
};

test("project creation accepts only explicit supported audiences", () => {
  const create = { action: "createProject", organizationId: "org", name: "Launch" } as const;
  expect(tasksWrite.parse(create)).toEqual(create);
  for (const audience of ["private", "workspace_view", "workspace_edit"] as const)
    expect(tasksWrite.parse({ ...create, audience })).toEqual({ ...create, audience });
  for (const audience of [null, "public", "owner", "workspace_owner"])
    expect(tasksWrite.safeParse({ ...create, audience }).success).toBe(false);
});

test("project edits accept only supplied fields, including label-only changes", () => {
  const update = { action: "updateProject", organizationId: "org", projectEntityId: id } as const;
  for (const patch of [
    { name: "Launch" },
    { description: "" },
    { taskLabelChanges: { remove: [id] } },
  ])
    expect(tasksWrite.parse({ ...update, ...patch })).toEqual({ ...update, ...patch });
  for (const patch of [
    {},
    { name: " " },
    { description: null },
    { name: "Launch", taskLabels: [] },
    { name: "Launch", audience: "workspace_edit" },
  ])
    expect(tasksWrite.safeParse({ ...update, ...patch }).success).toBe(false);
});

test("a task update requires at least one valid task field", () => {
  expect(tasksWrite.safeParse({ ...updateTask, status: "completed" }).success).toBe(true);
  expect(tasksWrite.safeParse({ ...updateTask, status: "blocked" }).success).toBe(false);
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
