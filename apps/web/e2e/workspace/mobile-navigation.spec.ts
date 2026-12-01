import { conversation, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("phone app navigation is labelled, fits, and keeps the last place in each app", async ({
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
  await expect(navigation.getByRole("link", { name: /^Messages/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await navigation.getByRole("link", { name: "Tasks", exact: true }).tap();
  await page.getByRole("button", { name: /^Projects:/ }).tap();
  await page.getByRole("menuitem", { name: selectedProject.name, exact: true }).tap();
  await expect(
    page.getByRole("heading", { name: selectedProject.name, exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-navigation-project", { fullPage: false });
  await navigation.getByRole("link", { name: /^Messages/ }).tap();
  await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
  await expect(editor).toHaveText("Keep this draft while I check the tasks.");
  // Tapping the app you are in returns to its start: Chat goes back to the conversation list.
  await navigation.getByRole("link", { name: /^Messages/ }).tap();
  await expect(
    page.getByRole("complementary", { name: "Conversations", exact: true }),
  ).toBeVisible();
  await expect(editor).toBeHidden();
  await navigation.getByRole("link", { name: "Tasks", exact: true }).tap();
  await expect(page).toHaveURL(new RegExp(`projectId=${selectedProject.entityId}`));
  await navigation.getByRole("button", { name: "All apps", exact: true }).tap();
  const apps = page.getByRole("dialog", { name: "Apps", exact: true });
  await expect(apps).toBeVisible();
  await expect(apps.getByRole("button", { name: /^Signed in as/ })).toBeVisible();
  await expect(apps.getByRole("link", { name: "Contacts", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-app-switcher", { fullPage: false });
  await apps.getByRole("link", { name: "CRM", exact: true }).tap();
  await expect(apps).toBeHidden();
  await expect(page).toHaveURL(/\/crm/);
  await expect(navigation.getByRole("button", { name: "All apps", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await captureScreenshot(page, "mobile-navigation-crm", { fullPage: false });

  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await navigation.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    for (const control of await navigation.locator("a,button").all()) {
      const bounds = (await control.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      const label = control.locator("span").last();
      const labelBounds = (await label.boundingBox())!;
      expect(labelBounds.x).toBeGreaterThanOrEqual(bounds.x);
      expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      expect(
        await label.evaluate((element) => element.scrollWidth <= element.clientWidth),
        "Navigation labels must not be cut off",
      ).toBe(true);
    }
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await navigation.getByRole("button", { name: "All apps", exact: true }).tap();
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

test.describe("fullscreen desktop stays unchanged", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("desktop keeps the icon rail, hover toolbar, and keyboard hints", async ({
    actors,
    client,
  }) => {
    const channel = await conversation(actors.sender);
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "Desktop layout remains unchanged.",
    });
    const user = await client(actors.sender);
    const { page } = user;
    await visit(user, channel.id);
    await expect(page.getByRole("textbox", { name: /^Message / })).toHaveCSS("font-size", "14px");
    const rail = page.getByRole("navigation", { name: "Apps", exact: true });
    expect((await rail.boundingBox())!.width).toBe(56);
    await expect(rail.getByRole("button", { name: "All apps", exact: true })).toHaveCount(0);
    await expect(rail.getByRole("button", { name: /^Signed in as/ })).toBeVisible();
    const row = page.getByRole("article").filter({ hasText: "Desktop layout remains unchanged." });
    await row.hover();
    const actions = row.getByRole("group", { name: "Message actions", exact: true });
    await expect(actions).toHaveCSS("position", "absolute");
    await expect(actions).toHaveCSS("opacity", "1");
    // The always-visible actions button and the actions sheet are touch-only.
    await expect(
      row.getByRole("button", { name: "Open message actions", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Bold", exact: true }).hover();
    await expect(
      page.getByRole("tooltip", { name: /Bold/ }).locator('[data-slot="kbd-group"]'),
    ).toBeVisible();
    await captureScreenshot(page, "desktop-messaging-unchanged", { fullPage: false });
  });
});
