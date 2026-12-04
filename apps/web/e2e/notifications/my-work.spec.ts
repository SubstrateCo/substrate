import { post, test, visit } from "../test-support/fixtures";
import { detail, project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("Assigned opens the viewer's open assigned task and leaves out unassigned and completed work", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const data = await detail(actors.sender, created.entityId);
  const self = data.actors.find((actor) => actor.name === actors.sender.name)!;
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title: "Review the assigned launch",
    description: "",
    assigneeActorEntityId: self.entityId,
  });
  for (const [title, extra] of [
    ["An unassigned launch", {}],
    ["A completed launch", { assigneeActorEntityId: self.entityId, status: "completed" }],
  ] as const)
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      title,
      description: "",
      ...extra,
    });
  const user = await client(actors.sender);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Assigned", exact: true }).click();
  const work = user.page.getByRole("region", { name: "Assigned work", exact: true });
  const assigned = work.getByRole("link", { name: /^Review the assigned launch/ });
  await expect(assigned).toBeVisible();
  await expect(work.getByRole("link")).toHaveCount(1);
  await assigned.click();
  await expect(
    user.page.getByRole("heading", { name: "Review the assigned launch", exact: true }),
  ).toBeVisible();
  await expect(user.page).toHaveURL(new RegExp(`record=${task.id}`));
  expect(new URL(user.page.url()).pathname).toBe("/notifications");
});
