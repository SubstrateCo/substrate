import { seedCalendar } from "../test-support/calendar";
import { test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("phone calendars expose every weekday and readable events without sideways scrolling", async ({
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
  await seedCalendar(account);
  const user = await client(account);
  const { page } = user;
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await visit(user, undefined, "/calendar", { date: "2020-01-15", view: "week" });
    const days = page.getByRole("group", { name: "Week days", exact: true });
    await expect(days.getByRole("button")).toHaveCount(7);
    for (const button of await days.getByRole("button").all()) {
      await expect(button).toBeInViewport();
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    await days.getByRole("button", { name: "Friday, January 17, 2020", exact: true }).click();
    await expect(days.getByRole("button", { pressed: true })).toHaveAccessibleName(
      "Friday, January 17, 2020",
    );
    await expect(page.getByTestId("week-time-columns").locator(":scope > *")).toHaveCount(1);
    await days.getByRole("button", { name: "Wednesday, January 15, 2020", exact: true }).click();
    await expect(page.getByRole("link", { name: /Pricing review/ })).toBeVisible();
    await captureScreenshot(page, `mobile-calendar-week-fixed-${width}`, { fullPage: false });
    await expect(
      page.getByRole("checkbox", { name: "Customer meetings", exact: true }),
    ).toBeHidden();
    await page.getByRole("button", { name: "Calendars", exact: true }).click();
    const source = page.getByRole("checkbox", { name: "Customer meetings", exact: true });
    await expect(source).toBeVisible();
    await source.uncheck();
    await expect(page.getByRole("link", { name: /Pricing review/ })).toHaveCount(0);
    await source.check();
    await expect(page.getByRole("link", { name: /Pricing review/ })).toBeVisible();
    await page.keyboard.press("Escape");

    await visit(user, undefined, "/calendar", { date: "2020-01-15", view: "month" });
    const month = page.getByRole("region", { name: "Month", exact: true });
    await expect(
      month.getByRole("button", { name: "Saturday, January 18, 2020", exact: true }),
    ).toBeInViewport();
    expect(await month.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await month
      .getByRole("button", { name: "Wednesday, January 15, 2020, 3 events", exact: true })
      .click();
    const event = month.getByRole("link", { name: /Pricing review/ });
    await expect(event).toBeVisible();
    expect(await event.boundingBox().then((box) => box!.width)).toBeGreaterThan(200);
    await captureScreenshot(page, `mobile-calendar-month-fixed-${width}`, { fullPage: false });
    await event.click();
    await expect(page.getByRole("dialog", { name: "Event", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close event", exact: true }).click();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await visit(user, undefined, "/calendar", { date: "2020-01-15", view: "week" });
  await expect(page.getByTestId("week-time-columns").locator(":scope > *")).toHaveCount(7);
  await expect(
    page.getByRole("checkbox", { name: "Customer meetings", exact: true }),
  ).toBeVisible();
});
