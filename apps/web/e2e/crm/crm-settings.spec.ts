import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("CRM sections use a sidebar, and CRM settings discard drafts independently and persist both sections", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/crm", { section: "deals" });
  const sidebar = page.getByRole("complementary", { name: "CRM", exact: true });
  const navigation = sidebar.getByRole("navigation", { name: "CRM", exact: true });
  const deals = navigation.getByRole("link", { name: "Deals", exact: true });
  const settings = navigation.getByRole("link", { name: "Settings", exact: true });

  await test.step("CRM sections use a sidebar and preserve section navigation", async () => {
    await expect(deals).toHaveAttribute("aria-current", "page");
    const dealsBounds = await deals.boundingBox();
    const settingsBounds = await settings.boundingBox();
    expect(dealsBounds).not.toBeNull();
    expect(settingsBounds).not.toBeNull();
    expect(settingsBounds!.x).toBe(dealsBounds!.x);
    expect(settingsBounds!.y).toBeGreaterThan(dealsBounds!.y);

    await settings.click();
    await expect(page.getByRole("heading", { name: "CRM settings", exact: true })).toBeVisible();
    await expect(settings).toHaveAttribute("aria-current", "page");
    await expect(deals).not.toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(settings).toHaveAttribute("aria-current", "page");
  });

  await test.step("CRM settings discard drafts independently and persist both sections", async () => {
    await page.setViewportSize({ width: 1440, height: 720 });
    const pipeline = page.getByRole("region", { name: "Pipeline", exact: true });
    const defaults = page.getByRole("region", { name: "Deal defaults", exact: true });
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).toBeVisible();
    await expect(defaults.getByRole("combobox", { name: "Default currency" })).toBeVisible();
    for (const section of [pipeline, defaults]) {
      const save = section.getByRole("button", { name: "Save", exact: true });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport();
    }
    await pipeline.getByRole("textbox", { name: "Stage 1 name" }).fill("Qualified lead");
    await defaults.getByRole("combobox", { name: "Default currency" }).click();
    await page.getByRole("option", { name: "USD", exact: true }).click();
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).toHaveValue(
      "Qualified lead",
    );
    await expect(defaults.getByRole("button", { name: "Discard", exact: true })).toBeVisible();
    await defaults.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(defaults.getByRole("combobox", { name: "Default currency" })).toHaveText(
      "Not set",
    );
    await expect(pipeline.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await pipeline.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).not.toHaveValue(
      "Qualified lead",
    );

    await defaults.getByRole("combobox", { name: "Default currency" }).click();
    await page.getByRole("option", { name: "USD", exact: true }).click();
    await pipeline.getByRole("textbox", { name: "Stage 1 name" }).fill("Qualified lead");
    await defaults.getByRole("button", { name: "Save", exact: true }).click();
    await expect(defaults.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).toHaveValue(
      "Qualified lead",
    );
    await expect(pipeline.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await pipeline.getByRole("button", { name: "Save", exact: true }).click();
    await expect(pipeline.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.reload();
    await expect(defaults.getByRole("combobox", { name: "Default currency" })).toHaveText("USD");
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).toHaveValue(
      "Qualified lead",
    );

    await page.setViewportSize({ width: 800, height: 720 });
    await expect(pipeline.getByRole("textbox", { name: "Stage 1 name" })).toBeInViewport();
    await expect(defaults.getByRole("combobox", { name: "Default currency" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      800,
    );
  });

  await test.step("a narrow window switches CRM sections from the section menu", async () => {
    await page.setViewportSize({ width: 700, height: 900 });
    const mobileNavigation = page.getByRole("navigation", { name: "CRM sections", exact: true });
    await expect(mobileNavigation).toBeInViewport();
    await mobileNavigation.getByRole("button").first().click();
    await page.getByRole("menuitem", { name: "Deals", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Deals", exact: true })).toBeVisible();
  });
});
