import { conversation, test, visit } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
import { project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("workspace opens when the browser lacks idle callbacks", async ({ actors, client }) => {
  const channel = await conversation(actors.sender);
  const { page } = await client(actors.sender);
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "requestIdleCallback");
    Reflect.deleteProperty(window, "cancelIdleCallback");
  });
  await page.goto("/messages");
  await expect(
    page.getByRole("complementary", { name: "Conversations", exact: true }),
  ).toContainText(channel.name);
});

test("leaving Settings through a bottom app tab does not trap the app on a route error", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  await navigation.getByRole("button", { name: "All apps", exact: true }).tap();
  await page
    .getByRole("dialog", { name: "Apps", exact: true })
    .getByRole("link", { name: "Settings", exact: true })
    .tap();
  await expect(page).toHaveURL(/\/settings\/user\/?$/);
  await navigation.getByRole("link", { name: /^Tasks(?:,|$)/ }).tap();
  await expect(page).toHaveURL(/\/tasks\/?\?/);
  expect(new URL(page.url()).searchParams.get("workspaceId")).toBe(actors.sender.organizationId);
  await expect(page.getByRole("region", { name: "Tasks application", exact: true })).toBeVisible();
});

test("phone app tabs reopen the last destination and preserve the chat draft", async ({
  actors,
  client,
}) => {
  const [channel, selectedProject] = await Promise.all([
    conversation(actors.sender),
    project(actors.sender),
  ]);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Keep this draft while I check the tasks.");
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  const chatTab = navigation.getByRole("link", { name: /^Chat(?:,|$)/ });
  const tasksTab = navigation.getByRole("link", { name: /^Tasks(?:,|$)/ });
  const allApps = navigation.getByRole("button", { name: "All apps", exact: true });
  const apps = page.getByRole("dialog", { name: "Apps", exact: true });
  await expect(chatTab).toHaveAttribute("aria-current", "page");
  await allApps.tap();
  await apps.getByRole("link", { name: "Tasks", exact: true }).tap();
  const projects = page.getByRole("complementary", { name: "Projects", exact: true });
  await expect(projects).toBeVisible();
  expect(new URL(page.url()).searchParams.has("projectId")).toBe(false);
  await projects.getByRole("link", { name: selectedProject.name, exact: true }).tap();
  await expect(
    page.getByRole("heading", { name: selectedProject.name, exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-navigation-project", { fullPage: false });
  await chatTab.tap();
  await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
  await expect(editor).toHaveText("Keep this draft while I check the tasks.");
  // Tapping the current app returns to its landing page.
  await chatTab.tap();
  await expect(
    page.getByRole("complementary", { name: "Conversations", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.has("conversationId")).toBe(false);
  await allApps.tap();
  const messagesApp = apps.getByRole("link", { name: /^Chat(?:,|$)/ });
  await expect(messagesApp).toHaveAttribute("href", /^\/messages(?:\?|$)/);
  await messagesApp.tap();
  await expect(
    page.getByRole("complementary", { name: "Conversations", exact: true }),
  ).toBeVisible();
  await expect(editor).toBeHidden();
  expect(new URL(page.url()).searchParams.has("conversationId")).toBe(false);
  await tasksTab.tap();
  await expect(page).toHaveURL(new RegExp(`projectId=${selectedProject.entityId}`));
  await expect(
    page.getByRole("heading", { name: selectedProject.name, exact: true }),
  ).toBeVisible();
  await allApps.tap();
  await expect(apps).toBeVisible();
  await expect(apps.getByRole("button", { name: /^Signed in as/ })).toBeVisible();
  await expect(apps.getByRole("link", { name: "Contacts", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-app-switcher", { fullPage: false });
  await apps.getByRole("link", { name: "Contacts", exact: true }).tap();
  await expect(apps).toBeHidden();
  await expect(page).toHaveURL(/\/contacts/);
  await expect(allApps).toHaveAttribute("aria-current", "page");
  await captureScreenshot(page, "mobile-navigation-contacts", { fullPage: false });

  if (capturingScreenshots) {
    await page.setViewportSize({ width: 320, height: 640 });
    await allApps.tap();
    await captureScreenshot(page, "mobile-app-switcher-320", { fullPage: false });
  }
});
