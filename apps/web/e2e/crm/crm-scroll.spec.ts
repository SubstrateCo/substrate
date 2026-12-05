import { createCrm } from "../../../server/integration/test-support/crm";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("record lists scroll to the last row at 1440px and 390px, and company downloads save CSV and JSON files", async ({
  account,
  client,
}) => {
  await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      createCrm(account, {
        action: "createCompany",
        name: `Scroll account ${String(index).padStart(2, "0")}`,
      }),
    ),
  );
  const user = await client(account);
  const { page } = user;

  await test.step("company downloads save CSV and JSON files", async () => {
    await visit(user, undefined, "/contacts", { section: "companies" });
    for (const format of ["CSV", "JSON"]) {
      await page.getByRole("button", { name: "Download companies", exact: true }).click();
      const pending = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: `Download ${format}`, exact: true }).click();
      const download = await pending;
      expect(download.suggestedFilename()).toBe(`companies.${format.toLowerCase()}`);
      expect(await download.failure()).toBeNull();
    }
  });

  for (const viewport of [
    { width: 1440, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await test.step(`record lists can scroll to the last row at ${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await visit(user, undefined, "/contacts", { section: "companies" });
      const collection = page.getByRole(viewport.width === 390 ? "list" : "table", {
        name: "companies",
        exact: true,
      });
      await expect(collection.getByRole("link")).toHaveCount(40);
      const lastContact = collection.getByRole("link").last();
      const lastName = await lastContact.innerText();
      await expect(lastContact).not.toBeInViewport();
      await collection.getByRole("link").first().hover();
      await page.mouse.wheel(0, 5000);
      await expect(lastContact).toBeInViewport();
      if (viewport.width === 390)
        await expect(
          page
            .getByRole("navigation", { name: "Contacts sections", exact: true })
            .getByRole("button", { name: "New company", exact: true }),
        ).toBeInViewport();
      await expect(page.getByRole("button", { name: "Next page", exact: true })).toHaveCount(0);
      await lastContact.click();
      await expect(page.getByRole("heading", { name: lastName, exact: true })).toBeVisible();
    });
  }
});
