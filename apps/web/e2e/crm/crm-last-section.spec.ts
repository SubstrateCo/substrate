import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("CRM reopens the last list section but not settings, and back still returns to each visit", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/crm");
  await expect(page).toHaveURL(/section=deals/);
  const navigation = page
    .getByRole("complementary", { name: "CRM", exact: true })
    .getByRole("navigation", { name: "CRM", exact: true });
  await navigation.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(page).toHaveURL(/section=accounts/);
  await navigation.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/section=settings/);

  const apps = page.getByRole("navigation", { name: "Apps", exact: true });
  await apps.getByRole("link", { name: /^Messages/ }).click();
  await expect(page).toHaveURL(/\/messages/);
  await apps.getByRole("link", { name: "CRM", exact: true }).click();
  await expect(page).toHaveURL(/section=accounts/);
  await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/messages/);
  await page.goBack();
  await expect(page).toHaveURL(/section=settings/);
});
