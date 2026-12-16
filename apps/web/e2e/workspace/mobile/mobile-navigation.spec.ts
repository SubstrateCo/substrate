import { conversation, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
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

test("phone app tabs stay fixed, fit, and reopen each app's last destination", async ({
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
  const projects = page.getByRole("region", { name: "Choose a project", exact: true });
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
  await apps.getByRole("link", { name: "CRM (Experimental)", exact: true }).tap();
  await expect(apps).toBeHidden();
  await expect(page).toHaveURL(/\/crm/);
  await expect(allApps).toHaveAttribute("aria-current", "page");
  await captureScreenshot(page, "mobile-navigation-crm", { fullPage: false });

  for (const width of [320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await navigation.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await expect(navigation.locator("a,button")).toHaveCount(5);
    await expect(navigation.getByRole("link", { name: /^Inbox/ })).toBeVisible();
    await expect(allApps).toBeVisible();
    for (const control of await navigation.locator("a,button").all()) {
      const bounds = (await control.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      await expect(control).toHaveAccessibleName(/.+/);
      const label = control.locator("span").last();
      const labelBounds = (await label.boundingBox())!;
      expect(labelBounds.x).toBeGreaterThanOrEqual(bounds.x);
      expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      if (await control.getAttribute("href")) {
        const title = await control.getAttribute("title");
        expect(title, "App tabs keep their full name in their title").toBeTruthy();
        await expect(label).toHaveText(title!);
        const accessibleLabel = await control.getAttribute("aria-label");
        expect(
          accessibleLabel === title || accessibleLabel?.startsWith(`${title}, `),
          "The accessible label keeps the full destination name, with optional unread status",
        ).toBe(true);
      }
      if (await label.evaluate((element) => element.scrollWidth > element.clientWidth)) {
        await expect(label).toHaveCSS("text-overflow", "ellipsis");
        await expect(label).toHaveCSS("overflow-x", "hidden");
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await allApps.tap();
  for (const link of await apps
    .getByRole("navigation", { name: "All workspace apps" })
    .getByRole("link")
    .all()) {
    expect(
      await link
        .locator("span")
        .last()
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
      "App names must be readable in the phone switcher",
    ).toBe(true);
  }
  await captureScreenshot(page, "mobile-app-switcher-320", { fullPage: false });
});
