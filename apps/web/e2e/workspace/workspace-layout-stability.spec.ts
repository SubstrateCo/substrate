import { isolateContext } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Locator } from "@playwright/test";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`workspace layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("workspace details do not move the page or navigation targets", async ({
      account,
      client,
    }, testInfo) => {
      test.setTimeout(60_000);
      const { page } = await client(account);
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
      const alerts = apps.getByRole("link", { name: /^Notifications/ });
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
        // A bounded observation window makes the pending layout visible in the audit video.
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
      await expect(page.getByRole("region", { name: "Notifications", exact: true })).toBeVisible();
    });
  });
}
