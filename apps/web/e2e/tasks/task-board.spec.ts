import { post, test, visit } from "../test-support/fixtures";
import { detail, project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("a pending board move blocks overlapping drags and rolls back on failure", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  await post(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title: "Move safely",
  });
  const user = await client(actors.sender);
  const { page } = user;
  await page.setViewportSize({ width: 1920, height: 900 });
  await visit(user, undefined, "/tasks", { projectId: created.entityId });
  await page.getByRole("radio", { name: "Board", exact: true }).click();
  const board = page.getByRole("region", { name: "Task board", exact: true });
  const column = (name: string) => board.getByRole("region", { name, exact: true });
  const card = page.getByRole("link", { name: "Open Move safely", exact: true });
  async function drag(status: string) {
    const source = await card.boundingBox();
    const target = await column(status).boundingBox();
    if (!source || !target) throw new Error("Drag target missing");
    await card.hover();
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 10, source.y + source.height / 2);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 });
    await page.mouse.up();
  }
  await expect(card).toBeVisible();
  const release = Promise.withResolvers<void>();
  let writes = 0;
  await page.route("**/api/v1/tasks/mutations", async (route) => {
    writes++;
    await release.promise;
    await route.fulfill({
      status: 500,
      json: { success: false, error: { code: "INTERNAL_ERROR", message: "Unavailable" } },
    });
  });
  try {
    await drag("In progress");
    await expect(column("In progress").locator(card)).toBeVisible();
    await drag("In review");
    await expect(column("In progress").locator(card)).toBeVisible();
    release.resolve();
    await expect(column("Not started").locator(card)).toBeVisible();
    await expect(
      page.getByText("Couldn't change the status. It was set back.", { exact: true }),
    ).toBeVisible();
    expect(writes).toBe(1);
    expect((await detail(actors.sender, created.entityId)).tasks[0]?.status).toBe("not_started");
  } finally {
    release.resolve();
    await page.unroute("**/api/v1/tasks/mutations");
  }
});
