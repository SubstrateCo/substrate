import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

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
  const edge = await sheet.evaluate((element) => element.getBoundingClientRect().right);
  for (const control of await sheet.locator("a,button").all()) {
    const box = (await control.boundingBox())!;
    expect(box.x + box.width, "Every app and control stays inside the sheet").toBeLessThanOrEqual(
      edge,
    );
  }
});
