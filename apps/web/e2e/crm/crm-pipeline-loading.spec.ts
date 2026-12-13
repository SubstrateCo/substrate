import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("the empty pipeline cannot appear before its create action is ready", async ({
  account,
  client,
}) => {
  const { page } = await client(account);
  const release = Promise.withResolvers<void>();
  const settings = "**/api/v1/crm/settings?**";
  await page.route(settings, async (route) => {
    await release.promise;
    await route.continue();
  });
  try {
    const [board] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/crm/board"),
      page.waitForRequest(settings),
      page.goto(`/crm?workspaceId=${account.organizationId}`),
    ]);
    expect(board.ok(), "The board loads while settings are still pending").toBe(true);
    await board.finished();
    const loading = page.getByRole("status", { name: "Loading deals", exact: true });
    const title = page.getByRole("heading", { name: "No open deals", exact: true });
    await expect(loading).toBeVisible();
    await expect(title).toHaveCount(0);
    release.resolve();
    await expect(title).toBeVisible();
    await expect(
      page.getByRole("status").filter({ has: title }).getByRole("button", {
        name: "New deal",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(loading).toHaveCount(0);
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
});
