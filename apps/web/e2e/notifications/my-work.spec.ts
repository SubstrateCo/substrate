import { post, visit } from "../test-support/fixtures";
import { detail, project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

// Its own workspace: other specs leave open tasks and deals for the worker's shared actors.
test("Assigned opens the viewer's open assigned task and leaves out unassigned and completed work", async ({
  account,
  client,
}) => {
  const created = await project(account);
  const data = await detail(account, created.entityId);
  const self = data.actors.find((actor) => actor.name === account.name)!;
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: created.entityId,
    title: "Review the assigned launch",
    description: "",
    assigneeActorEntityId: self.entityId,
  });
  for (const [title, extra] of [
    ["An unassigned launch", {}],
    ["A completed launch", { assigneeActorEntityId: self.entityId, status: "completed" }],
  ] as const)
    await post(account, "tasks/mutations", {
      action: "createTask",
      organizationId: account.organizationId,
      projectEntityId: created.entityId,
      title,
      description: "",
      ...extra,
    });
  const user = await client(account);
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
