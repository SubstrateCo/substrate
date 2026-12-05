import { createCrm, writeCrm } from "../../../server/integration/test-support/crm";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 1100, height: 700 } });

test("Contacts reopens the last section, and long contact methods remain readable and editable in a narrow desktop window", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const navigation = page
    .getByRole("complementary", { name: "Contacts", exact: true })
    .getByRole("navigation", { name: "Contacts", exact: true });

  // This runs first: the fresh account has never stored a Contacts section.
  await test.step("Contacts reopens the last section, and back still returns to each visit", async () => {
    await visit(user, undefined, "/contacts");
    await expect(page).toHaveURL(/section=people/);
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
    // Return to the default section, so the record below opens as on a fresh account.
    await navigation.getByRole("link", { name: "People", exact: true }).click();
    await expect(page).toHaveURL(/section=people/);
  });

  const contact = await createCrm(account, { action: "createContact", displayName: "Jordan Lee" });
  const value =
    "jordan.launch.customer.operations.and.release.review@customer-success.example.test";
  const saved = await writeCrm(account, {
    action: "addIdentifier",
    contactEntityId: contact.entityId,
    type: "email",
    value,
    label: "Work",
  });
  expect(saved.ok()).toBe(true);
  await visit(user, undefined, "/contacts", { recordId: contact.entityId });
  const methods = page.getByRole("region", { name: "Contact methods", exact: true });
  const email = methods.getByText(value, { exact: true });
  await expect(email).toBeVisible();
  await expect
    .poll(() =>
      email.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          fits: element.scrollWidth <= element.clientWidth,
          wraps: element.clientHeight >= Number.parseFloat(style.lineHeight) * 2,
          unclipped: style.overflowY !== "hidden",
        };
      }),
    )
    .toEqual({ fits: true, wraps: true, unclipped: true });
  await methods.getByRole("button", { name: "Edit contact method", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit contact method", exact: true });
  await expect(editor.getByLabel("Email address", { exact: true })).toHaveValue(value);
  await editor.getByLabel("Label", { exact: true }).fill("Launch");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(email).toBeVisible();
  await expect(methods.getByText("Launch", { exact: true })).toBeVisible();
});
