import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("disabling Tasks blocks its entry points without deleting projects and re-enabling restores access", async ({
  account,
  client,
}) => {
  const organization = await provisionWorkspaceSession(
    account.request,
    "Apps workspace",
    `apps-${crypto.randomUUID()}`,
  );
  account.organizationId = organization.id;
  account.state = await account.request.storageState();
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/settings/organization/apps");
  const apps = page.getByRole("region", { name: "Workspace apps", exact: true });
  const tasksSwitch = apps.getByRole("switch", { name: "Tasks", exact: true });
  await expect(tasksSwitch).toBeChecked();
  const preserved = await project(account);
  await tasksSwitch.click();
  const confirm = page.getByRole("dialog", { name: "Disable Tasks?", exact: true });
  await expect(confirm).toContainText("Existing projects and tasks are preserved.");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(tasksSwitch).toBeChecked();
  await tasksSwitch.click();
  await confirm.getByRole("button", { name: "Disable Tasks", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tasksSwitch).not.toBeChecked();
  await visit(user, undefined, "/contacts");
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/contacts/);
  await visit(user, undefined, "/tasks", { projectId: preserved.entityId });
  await expect(page.getByRole("heading", { name: "Tasks is disabled", exact: true })).toBeVisible();
  await expect(page.getByText(preserved.name, { exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: /^Tasks/ }),
  ).toHaveCount(0);
  const search = page.getByRole("combobox", { name: "Search workspace", exact: true });
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await search.fill("project");
  await expect(page.getByRole("tab", { name: "Messages", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Tasks", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Projects", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await visit(user, undefined, "/settings/organization/apps");
  await tasksSwitch.click();
  await expect(tasksSwitch).toBeChecked();
  await visit(user, undefined, "/tasks", { projectId: preserved.entityId });
  await expect(page.getByText(preserved.name, { exact: true }).first()).toBeVisible();
});

test("member can read but not change workspace apps", async ({ actors, client }) => {
  const user = await client(actors.member);
  await visit(user, undefined, "/settings/organization/apps");
  await expect(user.page.getByRole("heading", { name: "Apps", exact: true })).toBeVisible();
  const workspace = user.page.getByRole("region", { name: "Workspace apps", exact: true });
  const tasks = workspace
    .getByRole("listitem")
    .filter({ has: user.page.getByText("Tasks", { exact: true }) });
  await expect(tasks.getByText("Enabled", { exact: true })).toBeVisible();
  await expect(workspace.getByRole("switch")).toHaveCount(0);
  const settings = user.page.getByRole("navigation", { name: "Settings sections", exact: true });
  await expect(settings.getByRole("link", { name: "Apps", exact: true })).toBeVisible();
  await expect(settings.getByRole("link", { name: "Members", exact: true })).toHaveCount(0);
});
