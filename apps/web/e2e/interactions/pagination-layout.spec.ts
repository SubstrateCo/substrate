import { createCrm } from "../../../server/integration/test-support/crm";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

// Both directory journeys need more people and companies than one page holds, so they share
// one seeded workspace.
test("people and organization tables paginate and reset after filtering; pages fit the screen; page turns and loading keep the table frame and pager in place; empty results hide the pager", async ({
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const now = new Date();
  for (let start = 0; start < 26; start += 13) {
    await Promise.all(
      Array.from({ length: Math.min(13, 26 - start) }, async (_, offset) => {
        const i = start + offset;
        const suffix = String(i).padStart(2, "0");
        const [contact, customer] = await Promise.all([
          createCrm(account, { action: "createContact", displayName: `Person ${suffix}` }),
          createCrm(account, { action: "createCompany", name: `Company ${suffix}` }),
        ]);
        await Promise.all([
          createCrm(account, {
            action: "setAffiliation",
            contactEntityId: contact.entityId,
            companyEntityId: customer.entityId,
            title: "Founder",
          }),
          createCrm(account, {
            action: "createInteraction",
            participants: [contact.entityId],
            kind: "note",
            occurredAt: new Date(+now + i).toISOString(),
            summary: "Introduced the workspace.",
          }),
        ]);
      }),
    );
  }
  const user = await client(account);
  const { page } = user;

  // The layout loop runs first, on the default directory sort; the paginate step sets its own.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await visit(user, undefined, "/interactions", { section: "people", days: "all" });
    const table = page.getByRole("table", { name: "People directory", exact: true });
    const pager = page.getByRole("navigation", { name: "People directory pagination" });
    const next = pager.getByRole("button", { name: "Next page", exact: true });
    const results = page.getByRole("region", { name: "People directory results", exact: true });
    const fits = () => results.evaluate((element) => element.scrollHeight <= element.clientHeight);
    await expect(next).toBeEnabled();
    await expect(table.getByRole("row").nth(2)).toBeVisible();
    const rows = await table.getByRole("row").count();
    expect(rows).toBeGreaterThan(2);
    expect(await fits()).toBe(true);
    await expect(pager).toBeInViewport();
    const position = await pager.boundingBox();
    await next.click();
    await expect(page.getByText("Page 2", { exact: true })).toBeVisible();
    await expect(async () => {
      expect((await pager.boundingBox())!.y).toBeCloseTo(position!.y, 0);
    }).toPass({ timeout: 2_000 });
    expect(await fits()).toBe(true);
    await pager.getByRole("button", { name: "Previous page", exact: true }).click();
    await expect(table.getByRole("row")).toHaveCount(rows);

    await page.setViewportSize({ width, height: 900 });
    await expect(async () => {
      expect(await table.getByRole("row").count()).toBeGreaterThan(rows);
    }).toPass({ timeout: 5_000 });
    expect(await fits()).toBe(true);
    await page.setViewportSize({ width, height: 720 });
    await expect(table.getByRole("row")).toHaveCount(rows);

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const path = "**/api/v1/context/interactions/directory?*";
    await page.route(path, async (route) => {
      if (new URL(route.request().url()).searchParams.get("search") === "No matching person")
        await held;
      await route.continue();
    });
    try {
      const search = page.getByRole("searchbox", { name: "Search people", exact: true });
      await search.scrollIntoViewIfNeeded();
      const before = await pager.boundingBox();
      await search.fill("No matching person");
      await expect(table).toHaveAttribute("aria-busy", "true");
      await expect(pager).toBeVisible();
      expect((await pager.boundingBox())!.y).toBeCloseTo(before!.y, 0);
      await expect(next).toBeDisabled();
      release();
      await expect(page.getByText("No matching people", { exact: true })).toBeVisible();
      await expect(pager).toHaveCount(0);
    } finally {
      release();
      await page.unroute(path);
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await test.step("people and organization tables paginate and reset after filtering", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await visit(user, undefined, "/interactions", { section: "people", days: "all" });
    for (const type of ["people", "companies"] as const) {
      if (type === "companies")
        await page.getByRole("link", { name: "Companies", exact: true }).click();
      await page.getByRole("button", { name: /^Sort: / }).click();
      await page.getByRole("menuitemradio", { name: "Name", exact: true }).click();
      const table = page.getByRole("table", {
        name: type === "people" ? "People directory" : "Organization directory",
        exact: true,
      });
      const first = table.getByRole("link", {
        name: type === "people" ? "Person 00" : "Company 00",
        exact: true,
      });
      await expect(first).toBeVisible();
      const rows = await table.getByRole("row").count();
      await page.getByRole("button", { name: "Next page", exact: true }).click();
      await expect(page.getByText("Page 2", { exact: true })).toBeVisible();
      await expect(first).toHaveCount(0);
      await expect(
        table.getByRole("link", {
          name: `${type === "people" ? "Person" : "Company"} ${String(rows - 1).padStart(2, "0")}`,
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("searchbox", {
          name: type === "people" ? "Search people" : "Search organizations",
          exact: true,
        })
        .fill(type === "people" ? "Person 25" : "Company 25");
      await expect(table.getByRole("row")).toHaveCount(2);
      await expect(page.getByRole("button", { name: "Previous page", exact: true })).toBeDisabled();
    }
    await page.emulateMedia({ colorScheme: "light" });
  });
});
