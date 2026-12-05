import { conversation, inviteMember, test, visit, type Client } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Page } from "@playwright/test";

type Check = (page: Page, width: number) => Promise<void>;
type SettingsPage = {
  path: string;
  title: string;
  widths?: number[];
  ready?: (page: Page) => Promise<void>;
  check?: Check;
};

// Each page loads once and is measured at every width, instead of one test per page.
async function reviewPages(user: Client, pages: SettingsPage[]) {
  const { page } = user;
  for (const { path, title, widths = [1440, 1920, 900, 390], ready, check } of pages) {
    await test.step(`${title} fits every window size`, async () => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await visit(user, undefined, path);
      const content = page.locator('[data-slot="settings-content"]').first();
      await expect(content).toBeVisible();
      await expect(
        content.getByRole("heading", { name: title, exact: true }).first(),
      ).toBeVisible();
      await expect(content.locator('[data-slot="skeleton"]')).toHaveCount(0);
      await ready?.(page);
      await page.evaluate(() => document.fonts.ready);
      const name = path.replaceAll("/", "-").slice(1);
      for (const width of widths) {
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
          await check?.(page, width);
        }).toPass();
        await captureScreenshot(page, `${name}-${width}`, { fullPage: false });
      }
    });
  }
}

// Two details regions stay stacked in one column at the wide, narrow and phone sizes.
function grouped(first: string, second: string): Check {
  return async (page, width) => {
    if (width === 1440) return;
    const left = page
      .getByRole("region", { name: first, exact: true })
      .filter({ has: page.getByRole("heading", { name: first, exact: true }) });
    const right = page.getByRole("region", { name: second, exact: true });
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
    const a = await left.boundingBox();
    const b = await right.boundingBox();
    expect(a!.x).toBe(b!.x);
    expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height);
  };
}

async function appCards(page: Page, width: number) {
  if (width === 1440) return;
  const content = page.locator('[data-slot="settings-content"]');
  const messages = page.getByRole("region", { name: "Messages", exact: true });
  const calendar = page.getByRole("region", { name: "Calendar", exact: true });
  const box = await content.boundingBox();
  const frame = await content.locator("..").boundingBox();
  expect(box!.x - frame!.x).toBeLessThanOrEqual(24);
  expect(frame!.x + frame!.width - box!.x - box!.width).toBeLessThanOrEqual(24);
  expect((await calendar.boundingBox())!.width).toBeCloseTo(
    (await messages.boundingBox())!.width,
    0,
  );
  for (const card of [messages, calendar]) {
    const title = card.locator('[data-slot="item-title"]');
    const fits = await title.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().width <= element.getBoundingClientRect().width + 1;
    });
    expect(fits, "the complete app name fits its title").toBe(true);
    expect(
      await card.evaluate((element) => element.scrollWidth <= element.clientWidth),
      "the app card has no horizontal overflow",
    ).toBe(true);
  }
  const toggle = await calendar.getByRole("switch").boundingBox();
  const card = await calendar.boundingBox();
  expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(card!.x + card!.width);
}

test("user settings fit every window size, keep desktop guidance, and save the profile name", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await reviewPages(user, [
    { path: "/settings/user", title: "Profile", check: grouped("Profile picture", "Name") },
    {
      path: "/settings/user/preferences",
      title: "Preferences",
      // The desktop browser keeps hover guidance.
      ready: (current) =>
        expect(
          current.getByText("Shown first when you point at a message. Select one to replace it.", {
            exact: true,
          }),
        ).toBeVisible(),
      check: grouped("Appearance", "Messages"),
    },
    { path: "/settings/user/media", title: "Audio & video" },
    {
      path: "/settings/user/notifications",
      title: "Notifications",
      // The desktop browser keeps the taskbar preference.
      ready: async (current) => {
        await expect(
          current.getByText(
            "Alerts are system notifications on this computer. Every item stays in your notification feed, even when alerts are off.",
            { exact: true },
          ),
        ).toBeVisible();
        await expect(
          current.getByRole("combobox", { name: "Flash taskbar", exact: true }),
        ).toBeVisible();
      },
    },
    { path: "/settings/user/invitations", title: "Your invitations" },
  ]);

  await test.step("profile name validates, discards, and saves without changing other profile details", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(user, undefined, "/settings/user");
    const name = page.getByLabel("Full name", { exact: true });
    await expect(name).toHaveValue(account.name);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await name.fill("");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter your name.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(name).toHaveValue(account.name);
    await expect(name).not.toHaveAttribute("aria-invalid", "true");
    await name.fill("Alex Morgan");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(name).toHaveValue("Alex Morgan");
    await expect(page.getByText(account.email, { exact: true })).toBeVisible();
  });
});

test("organization settings fit every window size without clipping app names or controls", async ({
  account,
  client,
}) => {
  await conversation(account);
  await inviteMember(account, "settings-review@example.test");
  const user = await client(account);
  await reviewPages(user, [
    { path: "/settings/organization", title: "General", check: grouped("Name", "Logo") },
    {
      path: "/settings/organization/apps",
      title: "Apps",
      widths: [1440, 1920, 1280, 900, 390],
      check: appCards,
    },
    { path: "/settings/organization/members", title: "Members" },
    { path: "/settings/organization/invitations", title: "Invitations" },
    { path: "/settings/organization/conversations", title: "Resources" },
    { path: "/settings/organization/sharing", title: "External collaboration" },
  ]);
});
