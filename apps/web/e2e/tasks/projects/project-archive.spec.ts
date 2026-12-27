import { post, test, visit } from "../../test-support/fixtures";
import { project, selectProjectView, share } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test("archiving a shared project makes it read-only for editors until its owner restores it", async ({
  actors,
  client,
}) => {
  await test.step("archive a project, open it read-only from Archived, and restore it", async () => {
    const created = await project(actors.sender);
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      title: "Archived work",
    });
    await share(actors.sender, created.entityId, actors.member.name, "edit");
    const owner = await client(actors.sender);
    const { page } = owner;
    await visit(owner, undefined, "/tasks", { projectId: created.entityId });
    await expect(page.getByRole("button", { name: "New task", exact: true })).toBeVisible();
    await selectProjectView(page, "Settings");
    await expect(page.getByRole("button", { name: "Delete project", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Archive project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Archive “${created.name}”?`, exact: true });
    await dialog.getByRole("button", { name: "Archive project", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const notice = page.getByRole("status").filter({ hasText: "read-only" });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/Archived by .+ on \w{3} \d{1,2}\. This project/);
    await expect(page.getByRole("button", { name: "New task", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete project", exact: true })).toBeVisible();
    const archived = page.getByRole("region", { name: "Archived projects", exact: true });
    await expect(archived.getByRole("link", { name: created.name, exact: true })).toBeVisible();

    const editor = await client(actors.member);
    await visit(editor, undefined, "/tasks", { projectId: created.entityId });
    await expect(editor.page.getByRole("status").filter({ hasText: "read-only" })).toBeVisible();
    await expect(editor.page.getByRole("button", { name: "Restore project" })).toHaveCount(0);
    await expect(editor.page.getByRole("button", { name: "New task", exact: true })).toHaveCount(0);

    await notice.getByRole("button", { name: "Restore project", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New task", exact: true })).toBeVisible();
    await expect(archived.getByRole("link", { name: created.name, exact: true })).toHaveCount(0);
  });
});
