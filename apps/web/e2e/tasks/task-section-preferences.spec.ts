import { post, test, visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("project sections remember collapsed and expanded states independently after navigation and reload", async ({
  actors,
  client,
}) => {
  const first = await project(actors.sender);
  const second = await project(actors.sender);
  for (const created of [first, second]) {
    for (const status of ["not_started", "in_progress"] as const) {
      await post(actors.sender, "tasks/mutations", {
        action: "createTask",
        organizationId: actors.sender.organizationId,
        projectEntityId: created.entityId,
        title: `${created.name} ${status}`,
        status,
      });
    }
  }
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, undefined, "/tasks", { projectId: first.entityId });
  const notStarted = page.getByRole("button", { name: "Not started 1", exact: true });
  const inProgress = page.getByRole("button", { name: "In progress 1", exact: true });
  await notStarted.click();
  await expect(notStarted).toHaveAttribute("aria-expanded", "false");
  await expect(inProgress).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("button", { name: new RegExp(`^Not started: ${first.name}`) }),
  ).toBeHidden();

  await page.getByRole("link", { name: second.name, exact: true }).click();
  await expect(notStarted).toHaveAttribute("aria-expanded", "true");
  await inProgress.click();
  await page.getByRole("link", { name: first.name, exact: true }).click();
  await expect(notStarted).toHaveAttribute("aria-expanded", "false");
  await expect(inProgress).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(notStarted).toHaveAttribute("aria-expanded", "false");
  await notStarted.click();
  await page.reload();
  await expect(notStarted).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("button", { name: new RegExp(`^Not started: ${first.name}`) }),
  ).toBeVisible();

  await page.getByRole("link", { name: second.name, exact: true }).click();
  await expect(notStarted).toHaveAttribute("aria-expanded", "true");
  await expect(inProgress).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(inProgress).toHaveAttribute("aria-expanded", "false");
});
