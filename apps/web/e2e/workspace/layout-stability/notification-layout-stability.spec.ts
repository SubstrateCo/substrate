import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`notification settings at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("initial sections resolve together before controls become interactive", async ({
      account,
      client,
    }, testInfo) => {
      const { page } = await client(account);
      const received = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      await page.route("**/api/v1/notifications/preferences", async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        received.resolve();
        await release.promise;
        await route.fulfill({ response });
      });
      const alerts = page.getByRole("switch", { name: "Show alerts", exact: true });
      const workspace = page.getByRole("heading", { name: "This workspace", exact: true });
      try {
        await page.goto("/settings/user/notifications");
        await received.promise;
        await expect(
          workspace,
          "Do not show lower controls while account sections can still move them",
        ).toHaveCount(0);
        await expect(alerts).toHaveCount(0);
        // Keep the pending boundary readable in the recorded comparison.
        await page.waitForTimeout(700);
      } finally {
        release.resolve();
        await page.unrouteAll({ behavior: "wait" });
      }
      await expect(alerts).toBeEnabled();
      await expect(workspace).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      const before = await workspace.boundingBox();
      // Watch for late first-load requests, not merely the route's ready signal.
      await page.waitForTimeout(700);
      const after = await workspace.boundingBox();
      await testInfo.attach("notification-sections", {
        body: JSON.stringify({ viewport, before, after }, null, 2),
        contentType: "application/json",
      });
      expect(before).not.toBeNull();
      expect(after).not.toBeNull();
      expect(
        Math.abs(before!.y - after!.y),
        "Workspace controls do not jump after first paint",
      ).toBeLessThan(1);
    });
  });
}
