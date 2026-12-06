import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("empty pipeline waits for its create-action dependencies at 390px and 1440px", async ({
  account,
  client,
}) => {
  const { page } = await client(account);
  for (const width of [390, 1440]) {
    await test.step(`empty pipeline waits for its create-action dependencies at ${width}px`, async () => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const held = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const delivered = Promise.withResolvers<void>();
      await page.route("**/api/v1/crm/settings?**", async (route) => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          delivered.resolve();
        }
      });
      try {
        const deals = page.waitForResponse(
          (response) => new URL(response.url()).pathname === "/api/v1/crm/board",
        );
        await page.goto(`/crm?workspaceId=${account.organizationId}`);
        await held.promise;
        await (await deals).finished();
        await expect(
          page.getByRole("status", { name: "Loading deals", exact: true }),
        ).toBeVisible();
        const title = page.getByRole("heading", { name: "No open deals", exact: true });
        await expect(title, "Do not render the empty state before its action is ready").toHaveCount(
          0,
        );
        release.resolve();
        await delivered.promise;
        await expect(title).toBeVisible();
        await expect(
          page.getByRole("status").filter({ has: title }).getByRole("button", {
            name: "New deal",
            exact: true,
          }),
        ).toBeEnabled();
        await expect(page.getByRole("status", { name: "Loading deals", exact: true })).toHaveCount(
          0,
        );
      } finally {
        release.resolve();
        await delivered.promise;
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }
});
