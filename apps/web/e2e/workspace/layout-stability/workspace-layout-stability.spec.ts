import { isolateContext } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { atEachViewport } from "../viewports";
import { expect, type Locator } from "@playwright/test";

test("workspace details do not move the page or navigation targets", async ({
  account,
  client,
}, testInfo) => {
  test.setTimeout(60_000);
  // Each viewport has its own page and throttled network, so the viewports run side by side.
  await atEachViewport("workspace layout", async (viewport) => {
    const { page } = await client(account);
    await page.setViewportSize(viewport);
    isolateContext(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200_000,
      uploadThroughput: 100_000,
    });
    const release = Promise.withResolvers<void>();
    const received = Promise.withResolvers<void>();
    await page.route("**/api/v1/organizations/current?**", async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      received.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    const heading = page.getByRole("heading", { name: "Preferences", exact: true });
    const apps = page.getByRole("navigation", { name: "Apps", exact: true });
    const alerts = apps.getByRole("link", { name: /^Inbox/ });
    const box = async (locator: Locator) => {
      await expect(locator).toBeVisible({ timeout: 30_000 });
      return (await locator.boundingBox())!;
    };
    let before;
    try {
      await page.goto(`/settings/user/preferences?workspaceId=${account.organizationId}`, {
        timeout: 30_000,
      });
      await received.promise;
      await expect(heading).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      before = { heading: await box(heading), alerts: await box(alerts) };
      // Hold workspace details for 700 ms, so slower throttled requests finish first.
      await page.waitForTimeout(700);
    } finally {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(
      page.getByRole("status", {
        name: "Loading workspace details",
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    if (viewport.width < 768)
      await expect(apps.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
    const after = { heading: await box(heading), alerts: await box(alerts) };
    await testInfo.attach("workspace-geometry", {
      body: JSON.stringify({ viewport, before, after }, null, 2),
      contentType: "application/json",
    });
    if (process.env.LAYOUT_SHIFT_AUDIT_PHASE !== "before") {
      expect(
        Math.abs(before!.heading.y - after.heading.y),
        "page title stays in place",
      ).toBeLessThan(1);
      expect(
        Math.abs(before!.alerts.x - after.alerts.x),
        "notification target stays in place",
      ).toBeLessThan(1);
      expect(
        Math.abs(before!.alerts.width - after.alerts.width),
        "navigation target keeps its width",
      ).toBeLessThan(1);
    }
    await alerts.click();
    await expect(page.getByRole("region", { name: "Inbox", exact: true })).toBeVisible();
  });
});
