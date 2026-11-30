import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("Contacts reopens the last section, and back still returns to each visit", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/contacts");
  await expect(page).toHaveURL(/section=people/);
  const navigation = page
    .getByRole("complementary", { name: "Contacts", exact: true })
    .getByRole("navigation", { name: "Contacts", exact: true });
  await navigation.getByRole("link", { name: "Companies", exact: true }).click();
  await expect(page).toHaveURL(/section=companies/);

  const apps = page.getByRole("navigation", { name: "Apps", exact: true });
  await apps.getByRole("link", { name: /^Messages/ }).click();
  await expect(page).toHaveURL(/\/messages/);
  await page.goto(`/contacts?workspaceId=${account.organizationId}`);
  await expect(page).toHaveURL(/section=companies/);
  await expect(page.getByRole("heading", { name: "Companies", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/messages/);
  await page.goBack();
  await expect(page).toHaveURL(/section=companies/);
});
