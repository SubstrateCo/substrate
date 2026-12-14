import { post, test, visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("opening the task assignee picker does not scroll the panel sideways", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title: "Keep my place",
  });
  const viewer = await client(actors.sender);
  const page = viewer.page;
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await visit(viewer, undefined, "/tasks", {
    projectId: created.entityId,
    taskId: task.id,
  });
  const panel = page.getByRole("region", { name: "Task details", exact: true });
  const assignee = panel.getByRole("combobox", { name: "Assignee: Unassigned", exact: true });
  await expect(assignee).toBeVisible();
  // Record scroll events, not just the final offset: the focus jump snaps back immediately.
  await assignee.evaluate((trigger) => {
    const sheet = trigger.closest<HTMLElement>("[data-slot=sheet-content]")!;
    sheet.dataset.sidewaysScroll = "false";
    sheet.addEventListener("scroll", () => {
      if (sheet.scrollLeft !== 0) sheet.dataset.sidewaysScroll = "true";
    });
  });
  await assignee.click();
  await expect(page.getByRole("combobox", { name: "Search people and agents" })).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Task", exact: true })).toHaveAttribute(
    "data-sideways-scroll",
    "false",
  );
});
