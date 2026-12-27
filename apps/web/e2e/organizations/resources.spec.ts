import { test, visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("an organization owner cleans up an unshared project without joining it", async ({
  actors,
  client,
}) => {
  const created = await project(actors.member);
  const retained = await project(actors.sender);
  const viewer = await client(actors.sender);
  const checkPrivateAccess = async () => {
    await visit(viewer, undefined, "/tasks", { projectId: created.entityId });
    await expect(
      viewer.page.getByRole("heading", { name: "Project unavailable", exact: true }),
    ).toBeVisible();
    await expect(
      viewer.page
        .getByRole("complementary", { name: "Projects", exact: true })
        .getByRole("link", { name: retained.name, exact: true }),
    ).toBeVisible();
    await expect(viewer.page.getByRole("link", { name: created.name, exact: true })).toHaveCount(0);
    await expect(viewer.page.getByRole("button", { name: "New task", exact: true })).toHaveCount(0);
  };
  await checkPrivateAccess();
  const sender = await client(actors.sender);
  await sender.page.goto(
    `/settings/organization/conversations?workspaceId=${actors.sender.organizationId}`,
  );
  await sender.page
    .getByRole("searchbox", { name: "Search resources", exact: true })
    .fill(created.name);
  const table = sender.page.getByRole("table", { name: "Organization resources" });
  const row = table.getByRole("row").filter({ hasText: created.name });
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole("button", { name: `Archive ${created.name}`, exact: true }).click();
  const archive = sender.page.getByRole("dialog", {
    name: `Archive ${created.name}?`,
    exact: true,
  });
  await archive.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(archive).toHaveCount(0);
  await expect(row.getByText("Archived", { exact: true })).toBeVisible();
  await checkPrivateAccess();
  await row.hover();
  await row.getByRole("button", { name: `Delete ${created.name}`, exact: true }).click();
  const remove = sender.page.getByRole("dialog", { name: `Delete ${created.name}?`, exact: true });
  await remove.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(row).toHaveCount(0);
});
