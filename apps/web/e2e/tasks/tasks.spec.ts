import { post, test, visit } from "../test-support/fixtures";
import { project, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("moving work to a private project clears another viewer's open inspector", async ({
  actors,
  client,
}) => {
  const source = await project(actors.sender);
  const destination = await project(actors.sender);
  await share(actors.sender, source.entityId, actors.member.name, "view");
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: source.entityId,
    title: "Moved private work",
  });
  const viewer = await client(actors.member);
  await visit(viewer, undefined, "/tasks", { projectId: source.entityId, taskId: task.id });
  await expect(
    viewer.page.getByRole("heading", { name: "Moved private work", exact: true }),
  ).toBeVisible();
  await post(actors.sender, "tasks/mutations", {
    action: "moveTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: source.entityId,
    taskEntityId: task.id,
    destinationProjectEntityId: destination.entityId,
    parentTaskEntityId: null,
  });
  await expect(
    viewer.page.getByRole("heading", { name: "Task unavailable", exact: true }),
  ).toBeVisible();
  await expect(viewer.page.getByText("Moved private work", { exact: true })).toHaveCount(0);
  await expect(viewer.page.getByText(destination.name, { exact: true })).toHaveCount(0);
});

test("a description draft survives canceled navigation and saves without overwriting a concurrent title", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title: "Original title",
  });
  const user = await client(actors.sender);
  await visit(user, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
  await user.page.getByRole("button", { name: "Edit task", exact: true }).click();
  const description = user.page.getByLabel("Task description", { exact: true });
  await description.fill("My description edit");
  await user.page.getByRole("button", { name: "Close task" }).click();
  await user.page.getByRole("button", { name: "Keep editing" }).click();
  await post(actors.sender, "tasks/mutations", {
    action: "updateTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    taskEntityId: task.id,
    title: "Another client's title",
  });
  await expect(
    user.page.getByRole("link", { name: /^Not started: Another client's title/ }),
  ).toBeVisible();
  await expect(description).toHaveValue("My description edit");
  const saved = user.page.waitForResponse(
    (response) =>
      response.url().endsWith("/tasks/mutations") &&
      response.request().postDataJSON()?.action === "updateTask",
  );
  await user.page.getByRole("button", { name: "Save", exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({ description: "My description edit" });
  expect(response.request().postDataJSON()).not.toHaveProperty("title");
  await expect(
    user.page.getByRole("heading", { name: "Another client's title", exact: true }),
  ).toBeVisible();
});
