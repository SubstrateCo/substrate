import { post, test, visit } from "../test-support/fixtures";
import { detail } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("dragging a task repeated in label lanes updates that task without losing its labels", async ({
  actors,
  client,
}) => {
  const actor = actors.sender;
  const created = await post<{ id: string }>(actor, "tasks/mutations", {
    action: "createProject",
    organizationId: actor.organizationId,
    name: "Swimlane drag",
    taskLabels: [
      { name: "Bug", color: "#ef4444" },
      { name: "Design", color: "#a855f7" },
    ],
  });
  const project = await detail(actor, created.id);
  const labelIds = project.project.taskLabels.map((label) => label.id);
  const task = await post<{ id: string }>(actor, "tasks/mutations", {
    action: "createTask",
    organizationId: actor.organizationId,
    projectEntityId: created.id,
    title: "Repeated task",
    labelIds,
  });
  const user = await client(actor);
  await visit(user, undefined, "/tasks", { projectId: created.id, layout: "board" });
  await user.page.getByRole("button", { name: /^Swimlanes:/ }).click();
  await user.page.getByRole("menuitemradio", { name: "Label", exact: true }).click();
  await expect(
    user.page.getByRole("button", { name: "Open Repeated task", exact: true }),
  ).toHaveCount(2);

  const bug = user.page.getByRole("region", { name: "Bug", exact: true });
  const card = bug.getByRole("button", { name: "Open Repeated task", exact: true });
  const target = bug.getByRole("region", { name: "In progress", exact: true });
  const sourceBox = await card.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error("Drag target missing");
  await user.page.mouse.move(sourceBox.x + 30, sourceBox.y + 10);
  await user.page.mouse.down();
  await user.page.mouse.move(targetBox.x + 50, targetBox.y + 50, { steps: 12 });
  await user.page.mouse.up();
  await expect
    .poll(async () => {
      const updated = (await detail(actor, created.id)).tasks.find(
        (candidate) => candidate.entityId === task.id,
      );
      return { status: updated?.status, labelIds: updated?.labelIds?.toSorted() };
    })
    .toEqual({ status: "in_progress", labelIds: labelIds.toSorted() });
  for (const name of ["Bug", "Design"]) {
    await expect(
      user.page
        .getByRole("region", { name, exact: true })
        .getByRole("region", { name: "In progress", exact: true })
        .getByRole("button", { name: "Open Repeated task", exact: true }),
    ).toBeVisible();
  }
});
