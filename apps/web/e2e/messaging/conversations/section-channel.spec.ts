import { test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

for (const failPlacement of [false, true]) {
  const scenario = failPlacement
    ? "placement retries keep the created channel and hide creation controls"
    : "a successful section placement opens the channel without a retry";
  test(scenario, async ({ account, client }) => {
    const createdSection = await account.request.post("/api/v1/messaging/sidebar/sections", {
      data: { organizationId: account.organizationId, name: "Product" },
    });
    expect(createdSection.ok()).toBe(true);
    const { data: section } = await createdSection.json();
    const user = await client(account);
    const { page } = user;
    await visit(user);
    await page.getByRole("button", { name: "Options for Product", exact: true }).click();
    await page.getByRole("menuitem", { name: "New channel…" }).click();
    const dialog = page.getByRole("dialog", { name: "New channel", exact: true });
    const name = `section-${crypto.randomUUID()}`;
    await dialog.getByLabel("Channel name", { exact: true }).fill(name);
    let creates = 0;
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/v1/messaging/conversations"
      )
        creates++;
    });
    let moves = 0;
    await page.route("**/api/v1/messaging/sidebar/move", async (route) => {
      moves++;
      if (failPlacement && moves === 1) return route.abort();
      if (failPlacement && moves === 2) {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        return route.abort();
      }
      return route.continue();
    });
    await dialog.getByRole("button", { name: "Create channel", exact: true }).click();
    if (failPlacement) {
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
        "Couldn’t reach the server",
      );
      await expect(
        page.getByRole("dialog").getByLabel("Channel name", { exact: true }),
      ).toHaveCount(0);
      const retry = page.getByRole("dialog", { name: "Channel created", exact: true });
      await expect(retry).toContainText(name);
      await expect(retry).toContainText("Product");
      await expect(retry.getByRole("checkbox")).toHaveCount(0);
      await expect(retry.getByPlaceholder("Search people and agents")).toHaveCount(0);
      await retry.getByRole("button", { name: "Retry placement" }).click();
      await expect(retry.getByRole("alert")).toContainText("Couldn’t reach the server");
      await retry.getByRole("button", { name: "Retry placement" }).click();
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
    expect(creates).toBe(1);
    expect(moves).toBe(failPlacement ? 3 : 1);
    await page.reload();
    await expect(
      page
        .getByRole("region", { name: "Product", exact: true })
        .getByRole("link", { name, exact: true }),
    ).toBeVisible();
    const response = await account.request.get("/api/v1/messaging/conversations", {
      params: { organizationId: account.organizationId },
    });
    expect(response.ok()).toBe(true);
    const result = await response.json();
    expect(result.data.filter((item: { name: string }) => item.name === name)).toEqual([
      expect.objectContaining({ sidebarSectionId: section.id }),
    ]);
  });
}
