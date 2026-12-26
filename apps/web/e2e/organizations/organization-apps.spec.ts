import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("owner enables independent apps, confirms disable, and restores preserved projects", async ({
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
  const calendarSwitch = page.getByRole("switch", { name: "Calendar", exact: true });
  const tablesSwitch = apps.getByRole("switch", { name: "Tables", exact: true });
  const tablesLink = page
    .getByRole("navigation", { name: "Apps", exact: true })
    .getByRole("link", { name: /^Tables/ });
  await expect(tasksSwitch).toBeChecked();
  await expect(tablesSwitch).toBeChecked();
  await expect(tablesLink).toHaveAttribute("href", /^\/tables(?:\?|$)/);
  await tablesSwitch.click();
  await page
    .getByRole("dialog", { name: "Disable Tables?" })
    .getByRole("button", { name: "Disable Tables" })
    .click();
  await expect(tablesLink).toHaveCount(0);
  await expect(tasksSwitch).toBeChecked();
  await tablesSwitch.click();
  await expect(tablesLink).toBeVisible();
  await tasksSwitch.click();
  await page
    .getByRole("dialog", { name: "Disable Tasks?" })
    .getByRole("button", { name: "Disable Tasks" })
    .click();
  await expect(tasksSwitch).not.toBeChecked();
  await expect(tablesSwitch).toBeChecked();
  await expect(calendarSwitch).not.toBeChecked();
  await expect(page.getByRole("region", { name: "Personal apps", exact: true })).toHaveCount(0);
  // The retired local mail app is gone; the only Inbox link is the notifications Inbox.
  await expect(
    page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: /^Inbox/ }),
  ).toHaveAttribute("href", /^\/notifications(?:\?|$)/);
  for (const core of ["Messages", "Contacts", "Agents", "Files", "Interfaces"])
    await expect(
      apps
        .getByRole("listitem")
        .filter({ has: page.getByText(core, { exact: true }) })
        .getByText("Required", { exact: true }),
    ).toBeVisible();
  await expect(apps.getByRole("switch", { name: "Files", exact: true })).toHaveCount(0);
  const contact = await createContactRecord(account, {
    action: "createContact",
    displayName: "App contact",
  });
  await visit(user, undefined, "/contacts", { recordId: contact.entityId });
  await expect(page.getByRole("heading", { name: "App contact", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add to contact", exact: true }).click();
  await expect(page.getByRole("button", { name: "Link company", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/contacts/);

  await visit(user, undefined, "/settings/organization/apps");
  await calendarSwitch.click();
  await expect(calendarSwitch).toBeChecked();
  await expect(tasksSwitch).not.toBeChecked();
  await visit(user, undefined, "/tasks");
  await expect(page.getByRole("heading", { name: "Tasks is disabled", exact: true })).toBeVisible();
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
  await visit(user, undefined, "/calendar");
  await expect(
    page.getByRole("heading", { name: "Calendar is disabled", exact: true }),
  ).toHaveCount(0);
  await visit(user, undefined, "/contacts", { recordId: contact.entityId });
  await page.getByRole("button", { name: "Add to contact", exact: true }).click();
  await expect(page.getByRole("button", { name: "Link company", exact: true })).toBeVisible();

  await visit(user, undefined, "/settings/organization/apps");
  await tasksSwitch.click();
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
  await visit(user, undefined, "/tasks", { projectId: preserved.entityId });
  await expect(page.getByRole("heading", { name: "Tasks is disabled", exact: true })).toBeVisible();
  await expect(page.getByText(preserved.name, { exact: true })).toHaveCount(0);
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
