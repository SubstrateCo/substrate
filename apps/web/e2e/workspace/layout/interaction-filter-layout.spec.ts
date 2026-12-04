import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`interaction filter layout ${viewport.width}px`, () => {
    test.use({ viewport });

    test("filters wait for app availability and stay in place while calendar options load", async ({
      account,
      client,
    }, testInfo) => {
      const enabled = await account.request.patch("/api/v1/organizations/apps", {
        data: {
          organizationId: account.organizationId,
          enabledApps: [
            "messages",
            "contacts",
            "interactions",
            "agents",
            "tasks",
            "crm",
            "calendar",
          ],
        },
      });
      expect(enabled.ok()).toBe(true);
      const { page } = await client(account);
      const held = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const delivered = Promise.withResolvers<void>();
      const calendarsHeld = Promise.withResolvers<void>();
      const calendarsRelease = Promise.withResolvers<void>();
      const calendarsDelivered = Promise.withResolvers<void>();
      await page.route("**/api/v1/organizations/apps?**", async (route) => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          delivered.resolve();
        }
      });
      await page.route("**/api/v1/calendar/settings?**", async (route) => {
        const response = await route.fetch();
        calendarsHeld.resolve();
        await calendarsRelease.promise;
        try {
          await route.fulfill({ response });
        } finally {
          calendarsDelivered.resolve();
        }
      });
      try {
        await page.goto(`/interactions?workspaceId=${account.organizationId}`);
        await held.promise;
        const filters = page.getByRole("group", { name: "Dashboard filters", exact: true });
        await expect(
          filters,
          "Do not paint a partial set of filters before app availability is known",
        ).toHaveCount(0);
        await expect(
          page.getByRole("status", { name: "Loading your workspace", exact: true }),
        ).toBeVisible();
        release.resolve();
        await delivered.promise;
        await calendarsHeld.promise;
        const picker = filters.getByRole("button", { name: "Filter", exact: true });
        const period = filters.getByRole("button", { name: "Period: Last 30 days", exact: true });
        const loggedBy = filters.getByRole("button", { name: "Logged by: Me", exact: true });
        await expect(
          picker,
          "The complete filter set is present before calendar options resolve",
        ).toBeVisible();
        await expect(loggedBy).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const loading = {
          picker: await picker.boundingBox(),
          period: await period.boundingBox(),
          loggedBy: await loggedBy.boundingBox(),
        };
        await picker.click();
        await expect(
          page.getByRole("option", { name: "Source calendar", exact: true }),
        ).toBeVisible();
        await page.getByRole("option", { name: "Source calendar", exact: true }).click();
        await expect(page.getByText("Loading options", { exact: true })).toBeVisible();
        calendarsRelease.resolve();
        await calendarsDelivered.promise;
        await expect(page.getByText("No connected calendars", { exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        const loaded = {
          picker: await picker.boundingBox(),
          period: await period.boundingBox(),
          loggedBy: await loggedBy.boundingBox(),
        };
        await testInfo.attach("interaction-filter-layout", {
          contentType: "application/json",
          body: JSON.stringify({ viewport, loading, loaded }),
        });
        expect(
          loaded,
          "Resolving calendar options does not move or resize the filter controls",
        ).toEqual(loading);
      } finally {
        release.resolve();
        calendarsRelease.resolve();
      }
    });
  });
}
