import { post, test, visit } from "../test-support/fixtures";
import { project, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("task details do not offer self-assignment to a read-only viewer or in an archived project", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  await share(actors.sender, created.entityId, actors.member.name, "view");
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title: "Read-only task",
  });
  const viewer = await client(actors.member);
  await visit(viewer, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
  const panel = viewer.page.getByRole("region", { name: "Task details", exact: true });
  await expect(panel.getByRole("heading", { name: "Read-only task", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Assign to me", exact: true })).toHaveCount(0);
  await post(actors.sender, "tasks/mutations", {
    action: "archiveProject",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
  });
  const owner = await client(actors.sender);
  await visit(owner, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
  const archived = owner.page.getByRole("region", { name: "Task details", exact: true });
  await expect(
    archived.getByRole("heading", { name: "Read-only task", exact: true }),
  ).toBeVisible();
  await expect(archived.getByRole("button", { name: "Assign to me", exact: true })).toHaveCount(0);
});
