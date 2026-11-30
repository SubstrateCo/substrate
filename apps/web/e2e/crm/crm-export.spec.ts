import { createCrm } from "../../../server/integration/test-support/crm";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("company downloads save CSV and JSON files", async ({ account, client }) => {
  await createCrm(account, { action: "createCompany", name: "Northstar Export" });
  const user = await client(account);
  const { page } = user;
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
