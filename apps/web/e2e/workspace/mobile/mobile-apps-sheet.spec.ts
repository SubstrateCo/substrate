import { test, visit } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

test("a long account and workspace name never pushes apps past the phone sheet", async ({
  account,
  client,
}) => {
  // The account fixture's names are long, like "Account <uuid>".
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/messages");
  await page
    .getByRole("navigation", { name: "Apps", exact: true })
    .getByRole("button", { name: "All apps", exact: true })
    .tap();
  const sheet = page.getByRole("dialog", { name: "Apps", exact: true });
  await expect(sheet.getByRole("link", { name: "Contacts", exact: true })).toBeVisible();
  const switcher = sheet.getByRole("button", { name: /^Switch workspace, current:/ });
  await expect(switcher.getByText("Switch workspace", { exact: true })).toHaveCount(0);
  await expect(switcher).toHaveAttribute("aria-haspopup", "menu");
  const apps = sheet.getByRole("navigation", { name: "All workspace apps" });
  const tiles = apps.locator(":scope > a, :scope > button");
  const firstRow = await Promise.all(
    [0, 1, 2].map(async (index) => (await tiles.nth(index).boundingBox())!),
  );
  expect(firstRow[1].y).toBe(firstRow[0].y);
  expect(firstRow[2].y).toBe(firstRow[0].y);
  for (const tile of await tiles.all()) {
    await expect(tile).toHaveCSS("text-align", "center");
    const icon = (await tile.locator("svg").first().boundingBox())!;
    const label = (await tile.locator(":scope > span").last().boundingBox())!;
    expect(
      Math.abs(icon.x + icon.width / 2 - (label.x + label.width / 2)),
      "App labels are centered under their icons",
    ).toBeLessThan(1);
    expect(label.y, "App labels have space below their icons").toBeGreaterThan(
      icon.y + icon.height,
    );
  }
  await captureScreenshot(page, "mobile-apps-workspace-switcher-light");
  const edge = await sheet.evaluate((element) => element.getBoundingClientRect().right);
  for (const control of await sheet.locator("a,button").all()) {
    const box = (await control.boundingBox())!;
    expect(box.x + box.width, "Every app and control stays inside the sheet").toBeLessThanOrEqual(
      edge,
    );
  }
  await switcher.tap();
  await expect(page.getByRole("menuitem", { name: "Manage workspaces" })).toBeVisible();
  await captureScreenshot(page, "mobile-apps-workspace-switcher-open-light");
  await page.keyboard.press("Escape");
  if (capturingScreenshots) {
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await captureScreenshot(page, "mobile-apps-workspace-switcher-dark");
  }
  await page.setViewportSize({ width: 320, height: 480 });
  const settings = sheet.getByRole("link", { name: "Settings", exact: true });
  await expect(settings).toBeInViewport();
  const settingsBox = (await settings.boundingBox())!;
  const sheetBox = (await sheet.boundingBox())!;
  expect(settingsBox.width, "Settings spans the footer").toBeGreaterThan(sheetBox.width * 0.8);
  await settings.tap();
  await expect(sheet).not.toBeVisible();
  await expect(page).toHaveURL(/\/settings\/user/);
});
