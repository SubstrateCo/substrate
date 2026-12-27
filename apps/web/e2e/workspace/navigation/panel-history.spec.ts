import { createContactRecord } from "../../../../server/integration/test-support/contacts";
import { post, visit } from "../../test-support/fixtures";
import { project, selectProjectView } from "../../test-support/tasks";
import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("two rapid Close events return once without skipping the originating list", async ({
  account,
  client,
}) => {
  await createContactRecord(account, { action: "createContact", displayName: "Double close" });
  const user = await client(account);
  const { page } = user;
  const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
  await visit(user, undefined, "/messages");
  await visit(user, undefined, "/contacts");
  const base = page.url();
  await page.getByRole("link", { name: "Double close", exact: true }).click();
  await expect(sheet.getByRole("heading", { name: "Double close", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Close contact", exact: true }).evaluate((button) => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(base);
  await page.goForward();
  await expect(sheet).toBeVisible();
});

test("closing a reloaded record preserves the filter and replaces only the current entry", async ({
  account,
  client,
}) => {
  for (const displayName of ["Reloaded contact", "Direct contact"])
    await createContactRecord(account, { action: "createContact", displayName });
  const user = await client(account);
  const { page } = user;
  const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
  await visit(user, undefined, "/contacts", { search: "Reloaded" });
  await page.getByRole("link", { name: "Reloaded contact", exact: true }).click();
  await page.reload();
  await expect(sheet).toBeVisible();
  const length = await page.evaluate(() => history.length);
  await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("search")).toBe("Reloaded");
  await expect(page.getByRole("link", { name: "Direct contact", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Reloaded contact", exact: true })).toBeVisible();
});

test("a cancelled task dismissal keeps the draft and forward history", async ({
  account,
  client,
}) => {
  const created = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: created.entityId,
    title: "History task",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks");
  await expect(page).toHaveURL(new RegExp(`projectId=${created.entityId}`));
  await page
    .getByRole("link", { name: /^Not started: History task/ })
    .getByText("History task", { exact: true })
    .click();
  const sheet = page.getByRole("dialog", { name: "Task", exact: true });
  await expect(sheet).toBeVisible();
  await selectProjectView(page, "Settings");
  await expect(sheet).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
  await expect(page.getByRole("region", { name: "Project tasks" })).toBeVisible();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Edit task", exact: true }).click();
  await sheet.getByLabel("Task title", { exact: true }).fill("Unsaved history task");
  const selected = page.url();
  const length = await page.evaluate(() => history.length);
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page).toHaveURL(selected);
  await expect(sheet.getByLabel("Task title", { exact: true })).toHaveValue("Unsaved history task");
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goForward();
  await expect(sheet.getByRole("heading", { name: "History task", exact: true })).toBeVisible();
});
