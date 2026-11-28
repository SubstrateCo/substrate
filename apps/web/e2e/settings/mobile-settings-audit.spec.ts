import { seedCalendar } from "../test-support/calendar";
import { conversation, inviteMember, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe("desktop settings preserve their existing presentation", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("desktop browser keeps hover guidance and taskbar preferences", async ({
    account,
    client,
  }) => {
    const user = await client(account);
    await visit(user, undefined, "/settings/user/preferences");
    await expect(
      user.page.getByText("Shown first when you point at a message. Select one to replace it.", {
        exact: true,
      }),
    ).toBeVisible();
    await visit(user, undefined, "/settings/user/notifications");
    await expect(
      user.page.getByText(
        "Alerts are system notifications on this computer. Every item stays in your notification feed, even when alerts are off.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      user.page.getByRole("combobox", { name: "Flash taskbar", exact: true }),
    ).toBeVisible();
  });
});

const sections = [
  ["/settings/user", "Profile"],
  ["/settings/user/preferences", "Preferences"],
  ["/settings/user/notifications", "Notifications"],
  ["/settings/user/calendars", "Calendars"],
  ["/settings/user/invitations", "Your invitations"],
  ["/settings/organization", "General"],
  ["/settings/organization/apps", "Apps"],
  ["/settings/organization/members", "Members"],
  ["/settings/organization/invitations", "Invitations"],
  ["/settings/organization/conversations", "Conversations"],
  ["/settings/organization/sharing", "External collaboration"],
] as const;

for (const [path, label] of sections) {
  test(`mobile audit settings ${label}`, async ({ account, client }) => {
    const channel = label === "Conversations" ? await conversation(account) : undefined;
    if (label === "Invitations") await inviteMember(account, "mobile-invited@example.test");
    const user = await client(account);
    const { page } = user;
    await visit(user, undefined, path);
    const content = page.locator('[data-slot="settings-content"]');
    await expect(content).toBeVisible();
    if (label === "Notifications") {
      await expect(
        content.getByRole("combobox", { name: "Flash taskbar", exact: true }),
      ).toHaveCount(0);
      await expect(
        content.getByText(/Alerts are system notifications in the desktop app/),
      ).toBeVisible();
    }
    if (label === "Members") {
      await expect(content.getByRole("cell").filter({ hasText: account.name })).toBeVisible();
      await expect(content.getByText(account.email, { exact: true })).toBeVisible();
    }
    if (channel) await expect(content.getByText(channel.name, { exact: true })).toBeVisible();
    const name = path.replaceAll("/", "-").slice(1);
    await captureScreenshot(page, `mobile-${name}-top`, { fullPage: false });
    const regions = content.getByRole("region");
    for (let index = 0; index < (await regions.count()); index++) {
      const region = regions.nth(index);
      await region.scrollIntoViewIfNeeded();
      await captureScreenshot(page, `mobile-${name}-section-${index + 1}`, { fullPage: false });
      const box = await region.boundingBox();
      expect.soft(box!.x, `${label} section left edge`).toBeGreaterThanOrEqual(0);
      expect.soft(box!.x + box!.width, `${label} section right edge`).toBeLessThanOrEqual(391);
    }
    expect
      .soft(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${label} must not require page-level horizontal scrolling`,
      )
      .toBeLessThanOrEqual(390);
    const picker = page.getByRole("button", { name: `Settings: ${label}`, exact: true });
    await expect(picker).toBeVisible();
    await picker.click();
    await expect(page.getByRole("menuitem", { name: "Preferences", exact: true })).toBeVisible();
    await captureScreenshot(page, `mobile-${name}-navigation`, { fullPage: false });
    if (label === "Profile") {
      const lastSection = page.getByRole("menuitem", {
        name: "External collaboration",
        exact: true,
      });
      await lastSection.scrollIntoViewIfNeeded();
      await expect(lastSection).toBeInViewport();
      expect((await lastSection.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await captureScreenshot(page, "mobile-settings-navigation-last-section", { fullPage: false });
      await lastSection.click();
      await expect(
        page.getByRole("heading", { name: "External collaboration", exact: true }),
      ).toBeVisible();
    }
    await page.keyboard.press("Escape");
  });
}

test("mobile audit enabled calendar settings empty connected and account dialogs", async ({
  account,
  client,
}) => {
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: ["messages", "agents", "tasks", "crm", "calendar"],
    },
  });
  expect(enabled.ok()).toBe(true);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/settings/user/calendars");
  await expect(
    page.getByRole("heading", { name: "No calendars connected", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-settings-calendars-enabled-empty", { fullPage: false });
  await seedCalendar(account);
  await page.reload();
  await expect(page.getByText("Customer meetings", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-settings-calendars-connected", { fullPage: false });
  const row = page.getByRole("listitem").filter({ hasText: "Customer meetings" });
  await row.scrollIntoViewIfNeeded();
  await captureScreenshot(page, "mobile-settings-calendars-controls", { fullPage: false });
  const toggle = row.getByRole("switch", { name: "Create contacts and interactions", exact: true });
  await expect(toggle).toBeVisible();
  const box = await toggle.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await row.getByRole("button", { name: "Actions for Customer meetings", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Disconnect calendar", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-settings-calendars-menu", { fullPage: false });
  await page.getByRole("menuitem", { name: "Disconnect calendar", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await captureScreenshot(page, "mobile-settings-calendars-disconnect", { fullPage: false });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove account", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await captureScreenshot(page, "mobile-settings-calendars-remove-account", { fullPage: false });
});

test("mobile notification schedule and profile save remain usable", async ({ account, client }) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/settings/user/notifications");
  await page.getByRole("switch", { name: "Schedule", exact: true }).click();
  const days = page.getByRole("toolbar", { name: "Days with alerts", exact: true });
  await days.scrollIntoViewIfNeeded();
  await expect(days).toBeVisible();
  await captureScreenshot(page, "mobile-notification-schedule", { fullPage: false });
  const box = await days.boundingBox();
  expect.soft(box!.x + box!.width).toBeLessThanOrEqual(390);
  await visit(user, undefined, "/settings/user");
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Mobile reviewer");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeInViewport();
  await captureScreenshot(page, "mobile-profile-unsaved", { fullPage: false });
  await save.click();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Full name", exact: true })).toHaveValue(
    "Mobile reviewer",
  );
});
