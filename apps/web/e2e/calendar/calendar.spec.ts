import { seedCalendar } from "../test-support/calendar";
import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("closing a calendar event preserves Forward navigation", async ({ account, client }) => {
  const response = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: ["messages", "contacts", "agents", "files", "tasks", "calendar"],
    },
  });
  expect(response.ok()).toBe(true);
  await seedCalendar(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/calendar", { date: "2020-01-15" });
  const picker = page.getByRole("tablist", { name: "Calendar view", exact: true });
  const selectedView = picker.getByRole("tab", { selected: true });
  await expect(selectedView).toHaveText("Week");
  await picker.getByRole("tab", { name: "Month" }).click();
  await expect(selectedView).toHaveText("Month");
  await page.goBack();
  await expect(selectedView).toHaveText("Week");
  await page.goForward();
  await expect(selectedView).toHaveText("Month");
  await page
    .getByRole("region", { name: "Month", exact: true })
    .getByRole("link", { name: /Pricing review/ })
    .click();
  const panel = page.getByRole("dialog", { name: "Event", exact: true });
  await expect(panel).toBeVisible();
  const length = await page.evaluate(() => history.length);
  await panel.getByRole("button", { name: "Close event", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goForward();
  await expect(panel.getByRole("heading", { name: "Pricing review", exact: true })).toBeVisible();
});
