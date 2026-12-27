import { post, test, visit } from "../../test-support/fixtures";
import { project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test("Tasks restores the last project without extra history entries and falls back when it is archived", async ({
  actors,
  client,
}) => {
  await test.step("Tasks reopens the last viewed project, and back and forward still step through each visit", async () => {
    const [first, second] = await Promise.all([project(actors.sender), project(actors.sender)]);
    const user = await client(actors.sender);
    const { page } = user;
    await visit(user, undefined, "/tasks");
    await expect(page).toHaveURL(/projectId=/);
    const opened = new URL(page.url()).searchParams.get("projectId");
    const target = opened === first.entityId ? second : first;
    await page.getByRole("link", { name: target.name, exact: true }).click();
    const targetUrl = new RegExp(`projectId=${target.entityId}`);
    await expect(page).toHaveURL(targetUrl);
    await expect(page.getByRole("heading", { name: target.name, exact: true })).toBeVisible();

    const apps = page.getByRole("navigation", { name: "Apps", exact: true });
    await apps.getByRole("link", { name: /^Messages/ }).click();
    await expect(page).toHaveURL(/\/messages/);
    await apps.getByRole("link", { name: "Tasks", exact: true }).click();
    await expect(page).toHaveURL(targetUrl);
    await expect(page.getByRole("heading", { name: target.name, exact: true })).toBeVisible();

    // Reopening replaces the bare app URL, so history holds only the places the person saw.
    await page.goBack();
    await expect(page).toHaveURL(/\/messages/);
    await page.goForward();
    await expect(page).toHaveURL(targetUrl);
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(targetUrl);

    await visit(user, undefined, "/tasks");
    await expect(page).toHaveURL(targetUrl);
  });

  await test.step("Tasks opens the first project when the last viewed one is archived", async () => {
    // A second active project ensures there is one to fall back to.
    const [, archived] = await Promise.all([project(actors.sender), project(actors.sender)]);
    const user = await client(actors.sender);
    const { page } = user;
    await visit(user, undefined, "/tasks", { projectId: archived.entityId });
    await expect(page.getByRole("heading", { name: archived.name, exact: true })).toBeVisible();
    await post(actors.sender, "tasks/mutations", {
      action: "archiveProject",
      organizationId: actors.sender.organizationId,
      projectEntityId: archived.entityId,
    });
    await visit(user, undefined, "/tasks");
    await expect(page).toHaveURL(/projectId=/);
    expect(new URL(page.url()).searchParams.get("projectId")).not.toBe(archived.entityId);
  });
});
