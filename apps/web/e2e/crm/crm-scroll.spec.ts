import { createCrm } from "../../../server/integration/test-support/crm";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

for (const viewport of [
  { width: 1440, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`record lists can scroll to the last row at ${viewport.width}px`, async ({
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
