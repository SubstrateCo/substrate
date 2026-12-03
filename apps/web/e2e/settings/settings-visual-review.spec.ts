import { conversation, inviteMember, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

const pages = [
  ["/settings/user", "Profile"],
  ["/settings/user/preferences", "Preferences"],
  ["/settings/user/media", "Audio & video"],
  ["/settings/user/notifications", "Notifications"],
  ["/settings/user/invitations", "Your invitations"],
  ["/settings/organization", "General"],
  ["/settings/organization/apps", "Apps"],
  ["/settings/organization/members", "Members"],
  ["/settings/organization/invitations", "Invitations"],
  ["/settings/organization/conversations", "Resources"],
  ["/settings/organization/sharing", "External collaboration"],
] as const;

for (const [path, title] of pages) {
  test(`settings visual review: ${title}`, async ({ account, client }) => {
    if (title === "Resources") await conversation(account);
    if (title === "Invitations") await inviteMember(account, "settings-review@example.test");
    const user = await client(account);
    const { page } = user;
    await visit(user, undefined, path);
    const content = page.locator('[data-slot="settings-content"]').first();
    await expect(content).toBeVisible();
    await expect(content.getByRole("heading", { name: title, exact: true }).first()).toBeVisible();
    await expect(content.locator('[data-slot="skeleton"]')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const name = path.replaceAll("/", "-").slice(1);
    for (const width of [1440, 1920, 900, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await content.evaluate((element) => {
        element.closest('[data-slot="page-body"]')?.scrollTo(0, 0);
      });
      await expect(async () => {
        if (width === 1920) {
          const box = await content.boundingBox();
          expect(
            box!.width,
            "settings stay within a readable column on large displays",
          ).toBeLessThanOrEqual(896);
        }
        expect(
          await content.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
          `${title} content fits at ${width}px`,
        ).toBe(true);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `${title} fits the window`,
        ).toBe(true);
      }).toPass();
      await captureScreenshot(page, `${name}-${width}`, { fullPage: false });
      if (width === 1440) {
        const regions = content.getByRole("region");
        for (let index = 0; index < (await regions.count()); index++) {
          await regions.nth(index).scrollIntoViewIfNeeded();
          await captureScreenshot(page, `${name}-section-${index + 1}`, { fullPage: false });
        }
      }
    }
  });
}
