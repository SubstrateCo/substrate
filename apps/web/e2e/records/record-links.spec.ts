import { result } from "../../../server/integration/test-support/api";
import { createCrm } from "../../../server/integration/test-support/crm";
import { conversation, post, visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("a task links to a company, opens its backlink, and unlinks only after confirmation", async ({
  account,
  client,
}) => {
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Ship the connected release",
  });
  const company = await createCrm(account, {
    action: "createCompany",
    name: "Connected release customer",
    requestId: crypto.randomUUID(),
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks", { projectId: work.entityId, taskId: task.id });
  const taskView = page.getByRole("region", { name: "Task details", exact: true });
  const links = taskView.getByRole("region", { name: "Linked records", exact: true });
  await links.getByRole("button", { name: "Link record", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Link record", exact: true });
  await picker.getByRole("combobox", { name: "Record", exact: true }).click();
  await picker
    .getByPlaceholder("Search records", { exact: true })
    .fill("Connected release customer");
  await picker.getByRole("option", { name: "Connected release customer", exact: true }).click();
  await picker.getByRole("button", { name: "Link record", exact: true }).click();
  const linked = links.getByRole("link", { name: "Connected release customer", exact: true });
  await expect(linked).toBeVisible();
  await linked.click();
  const sheet = page.getByRole("dialog", { name: "Company", exact: true });
  await expect(
    sheet.getByRole("heading", { name: "Connected release customer", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("record")).toBe(company.entityId);
  const backlink = sheet.getByRole("region", { name: "Linked records", exact: true });
  await expect(
    backlink.getByRole("link", { name: "Ship the connected release", exact: true }),
  ).toBeVisible();
  await backlink
    .getByRole("button", { name: "Unlink Ship the connected release", exact: true })
    .click();
  const confirm = page.getByRole("dialog", {
    name: "Unlink Ship the connected release?",
    exact: true,
  });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    backlink.getByRole("link", { name: "Ship the connected release", exact: true }),
  ).toBeVisible();
  await backlink
    .getByRole("button", { name: "Unlink Ship the connected release", exact: true })
    .click();
  await confirm.getByRole("button", { name: "Unlink record", exact: true }).click();
  await expect(
    backlink.getByRole("link", { name: "Ship the connected release", exact: true }),
  ).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close company", exact: true }).click();
  await expect(taskView).toBeVisible();
  await expect(
    links.getByRole("link", { name: "Connected release customer", exact: true }),
  ).toHaveCount(0);
});

test("message record picking keeps only failed selections after a partial multi-kind link", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Review the multi-record launch",
  });
  const company = await createCrm(account, {
    action: "createCompany",
    name: "Multi-record launch customer",
    requestId: crypto.randomUUID(),
  });
  const channel = await conversation(account);
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Keep these records connected to the launch.",
  });
  await visit(user, channel.id);
  await page
    .getByRole("article")
    .filter({ hasText: "Keep these records connected to the launch." })
    .getByRole("button", { name: "More message actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Link existing records", exact: true });
  await picker.getByRole("combobox", { name: "Records", exact: true }).click();
  await picker
    .getByPlaceholder("Search records", { exact: true })
    .fill("Multi-record launch customer");
  await picker.getByRole("option", { name: "Multi-record launch customer", exact: true }).click();
  await picker
    .getByPlaceholder("Search records", { exact: true })
    .fill("Review the multi-record launch");
  await picker.getByRole("option", { name: "Review the multi-record launch", exact: true }).click();
  await page.keyboard.press("Escape");
  let denyTask = true;
  await page.route("**/api/v1/context/links", (route) => {
    if (route.request().postDataJSON().entityId === task.id && denyTask) {
      denyTask = false;
      return route.fulfill({
        status: 403,
        json: {
          success: false,
          error: { code: "FORBIDDEN", message: "Access changed" },
        },
      });
    }
    return route.continue();
  });
  await picker.getByRole("button", { name: "Link 2 items", exact: true }).click();
  const selection = picker.getByLabel("Selected records", { exact: true });
  await expect(
    selection.getByRole("button", {
      name: "Remove Multi-record launch customer from selection",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    selection.getByRole("button", {
      name: "Remove Review the multi-record launch from selection",
      exact: true,
    }),
  ).toBeVisible();
  const linkedIds = async () =>
    (
      await result<{ links: { entityId: string }[] }[]>(
        await account.request.post("/api/v1/context/message-page", {
          data: { organizationId: account.organizationId, messageIds: [message.id] },
        }),
      )
    )[0]!.links.map((link) => link.entityId);
  expect(await linkedIds()).toContain(company.entityId);
  expect(await linkedIds()).not.toContain(task.id);
  await picker.getByRole("button", { name: "Link item", exact: true }).click();
  await expect(picker).toHaveCount(0);
  expect(await linkedIds()).toEqual(expect.arrayContaining([company.entityId, task.id]));
});

test("record picking clears private selections when a search reports lost access", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const work = await project(account);
  await post(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Private selected launch",
  });
  const channel = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Check record picker access.",
  });
  await visit(user, channel.id);
  await page
    .getByRole("article")
    .filter({ hasText: "Check record picker access." })
    .getByRole("button", { name: "More message actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Link existing records", exact: true });
  await picker.getByRole("combobox", { name: "Records", exact: true }).click();
  await picker.getByPlaceholder("Search records", { exact: true }).fill("Private selected launch");
  await picker.getByRole("option", { name: "Private selected launch", exact: true }).click();
  await expect(
    picker.getByRole("button", {
      name: "Remove Private selected launch from selection",
      exact: true,
    }),
  ).toBeVisible();
  await page.route("**/api/v1/context/search", (route) =>
    route.fulfill({
      status: 403,
      json: { success: false, error: { code: "FORBIDDEN", message: "Workspace access changed" } },
    }),
  );
  await picker.getByPlaceholder("Search records", { exact: true }).fill("Access changed");
  await expect(picker.getByLabel("Selected records", { exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Link item", exact: true })).toBeDisabled();
});
