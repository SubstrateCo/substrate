import { conversation, inviteMember, test, visit, type Client } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

type Section = { path: string; label: string; check?: (page: Page) => Promise<void> };

// Each section loads by URL on the phone and names itself in the section picker. The picker
// then opens the next section, and it stays open after the last section.
async function auditSections(user: Client, sections: Section[]) {
  const { page } = user;
  for (const [index, { path, label, check }] of sections.entries()) {
    await test.step(`mobile audit settings ${label}`, async () => {
      await visit(user, undefined, path);
      const picker = page.getByRole("button", { name: `Settings: ${label}`, exact: true });
      await expect(picker).toBeVisible();
      const content = page.locator('[data-slot="settings-content"]');
      await expect(content.first()).toBeVisible();
      await check?.(page);
      const name = label.toLowerCase().replaceAll(" ", "-");
      await captureScreenshot(page, `mobile-settings-${name}-top`, { fullPage: false });
      const regions = content.getByRole("region");
      for (let region = 0; region < (await regions.count()); region++) {
        const box = await regions.nth(region).boundingBox();
        expect.soft(box!.x, `${label} section left edge`).toBeGreaterThanOrEqual(0);
        expect.soft(box!.x + box!.width, `${label} section right edge`).toBeLessThanOrEqual(391);
      }
      expect
        .soft(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `${label} must not require page-level horizontal scrolling`,
        )
        .toBeLessThanOrEqual(390);
      await picker.click();
      await expect(page.getByRole("menuitem", { name: "Preferences", exact: true })).toBeVisible();
      const next = sections.at(index + 1);
      if (next) {
        await page.getByRole("menuitem", { name: next.label, exact: true }).click();
        await expect(
          page.getByRole("button", { name: `Settings: ${next.label}`, exact: true }),
        ).toBeVisible();
      }
    });
  }
}

test("mobile user settings fit the phone, keep the schedule usable, and save the profile", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await auditSections(user, [
    { path: "/settings/user", label: "Profile" },
    { path: "/settings/user/preferences", label: "Preferences" },
    {
      path: "/settings/user/notifications",
      label: "Notifications",
      check: async (current) => {
        const content = current.locator('[data-slot="settings-content"]');
        await expect(
          content.getByText(/Alerts are system notifications in the desktop app/),
        ).toBeVisible();
        await expect(
          content.getByRole("combobox", { name: "Flash taskbar", exact: true }),
        ).toHaveCount(0);
      },
    },
    { path: "/settings/user/invitations", label: "Your invitations" },
  ]);

  await test.step("the last section in the phone picker is reachable", async () => {
    const lastSection = page.getByRole("menuitem", { name: "External collaboration", exact: true });
    await lastSection.scrollIntoViewIfNeeded();
    await expect(lastSection).toBeInViewport();
    expect((await lastSection.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await captureScreenshot(page, "mobile-settings-navigation-last-section", { fullPage: false });
    await lastSection.click();
    await expect(
      page.getByRole("heading", { name: "External collaboration", exact: true }),
    ).toBeVisible();
  });

  await test.step("mobile notification schedule and profile save remain usable", async () => {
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
});

test("mobile organization settings fit the phone and show list rows as cards", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  await inviteMember(account, "mobile-invited@example.test");
  const user = await client(account);
  const visibleText = (page: Page, text: string) =>
    page
      .locator('[data-slot="settings-content"]')
      .getByText(text, { exact: true })
      .filter({ visible: true });
  await auditSections(user, [
    { path: "/settings/organization", label: "General" },
    { path: "/settings/organization/apps", label: "Apps" },
    {
      path: "/settings/organization/members",
      label: "Members",
      // Phone lists show each row as a card; the hidden desktop table stays in the page.
      check: async (page) => {
        await expect(
          page
            .locator('[data-slot="settings-content"]')
            .getByRole("listitem")
            .filter({ hasText: account.name }),
        ).toBeVisible();
        await expect(visibleText(page, account.email)).toBeVisible();
      },
    },
    { path: "/settings/organization/invitations", label: "Invitations" },
    {
      path: "/settings/organization/conversations",
      label: "Resources",
      check: (page) => expect(visibleText(page, channel.name)).toBeVisible(),
    },
    { path: "/settings/organization/sharing", label: "External collaboration" },
  ]);
});
