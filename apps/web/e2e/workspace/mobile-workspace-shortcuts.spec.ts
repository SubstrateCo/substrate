import { post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("phone project and task shortcuts use accessible names without duplicate landing seeds", async ({
  account,
  client,
}) => {
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Launch plan",
  });
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createTask",
    projectEntityId: project.id,
    title: "Ship mobile",
  });
  const viewer = await client(account);
  const { page } = viewer;
  const nav = page.getByRole("navigation", { name: "Apps", exact: true });
  await visit(viewer, undefined, "/tasks", { tab: "tasks" });
  await expect(nav.getByRole("link", { name: "Tasks", exact: true })).toHaveCount(1);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const agents = nav.getByRole("link", { name: /^Agents/ });
    const label = agents.getByText("Agents", { exact: true });
    await expect(label).toBeVisible();
    expect(
      await label.evaluate((element) => element.scrollWidth <= element.clientWidth),
      "The complete Agents label fits even on a narrow phone",
    ).toBe(true);
    const box = (await agents.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await visit(viewer, undefined, "/tasks", { projectId: project.id });
  await expect(nav.getByRole("link", { name: "Launch plan", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Tasks", exact: true })).toHaveCount(1);
  await visit(viewer, undefined, "/tasks", { projectId: project.id, taskId: task.id });
  const inspector = page.getByRole("dialog", { name: "Task", exact: true });
  await expect(inspector.getByRole("heading", { name: "Ship mobile", exact: true })).toBeVisible();
  // The phone inspector is modal. Close it before using the workspace navigation behind it.
  await inspector.getByRole("button", { name: "Close task", exact: true }).tap();
  await expect(nav.getByRole("link", { name: "Ship mobile", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Launch plan", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-shortcuts-project-and-task-names-light");
  await nav.getByRole("link", { name: "Alerts", exact: true }).tap();
  await nav.getByRole("link", { name: "Ship mobile", exact: true }).tap();
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
  await expect(inspector.getByRole("heading", { name: "Ship mobile", exact: true })).toBeVisible();
  await page.route("**/api/v1/tasks/projects?*", (route) => route.abort("failed"));
  await page.reload();
  await inspector.getByRole("button", { name: "Close task", exact: true }).tap();
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("link", { name: "Ship mobile", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Launch plan", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Tasks", exact: true })).toHaveCount(1);
});

test("phone shortcuts remember exact conversations and separate threads across reloads", async ({
  actors,
  client,
}) => {
  const channel = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "channel",
    name: "Shortcut channel",
    private: false,
  });
  const first = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Plan the first launch",
  });
  const second = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Review the second launch",
  });
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  const viewer = await client(actors.sender);
  const { page } = viewer;
  const nav = page.getByRole("navigation", { name: "Apps", exact: true });
  await visit(viewer, channel.id);
  await expect(nav.getByRole("link", { name: "Shortcut channel", exact: true })).toBeVisible();
  await visit(viewer, channel.id, "/messages", { messageId: first.id });
  await expect(nav.getByRole("link", { name: "Plan the first launch", exact: true })).toBeVisible();
  await visit(viewer, channel.id, "/messages", { messageId: second.id });
  await expect(
    nav.getByRole("link", { name: "Review the second launch", exact: true }),
  ).toBeVisible();
  await visit(viewer, dm.id);
  await expect(nav.getByRole("link", { name: actors.member.name, exact: true })).toBeVisible();
  await expect(nav.locator("[data-slot=avatar]")).toHaveCount(1);
  await expect(nav.getByRole("link")).toHaveCount(5);
  await expect(nav.getByRole("button", { name: "All apps", exact: true })).toBeVisible();
  for (const control of await nav.locator("a,button").all()) {
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await captureScreenshot(page, "mobile-shortcuts-four-recent-destinations-light");
  await page.reload();
  await expect(nav.getByRole("link", { name: "Plan the first launch", exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Alerts", exact: true }).tap();
  await nav.getByRole("link", { name: "Plan the first launch", exact: true }).tap();
  await expect(page).toHaveURL(new RegExp(`messageId=${first.id}`));
  await expect(page.getByRole("complementary", { name: "Thread", exact: true })).toBeVisible();
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: first.id,
    body: "The newest reply must not replace the root excerpt",
  });
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByText("The newest reply must not replace the root excerpt"),
  ).toBeVisible();
  await expect(nav.getByRole("link", { name: "Plan the first launch", exact: true })).toBeVisible();
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await captureScreenshot(page, "mobile-shortcuts-exact-thread-dark");
  await nav.getByRole("button", { name: "All apps", exact: true }).tap();
  const apps = page.getByRole("dialog", { name: "Apps", exact: true });
  await expect(apps.getByRole("button", { name: "Search", exact: true })).toBeVisible();
  await expect(apps.getByRole("link", { name: "Tasks", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-shortcuts-apps-with-search-dark");
});
