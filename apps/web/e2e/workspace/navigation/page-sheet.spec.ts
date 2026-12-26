import { result } from "../../../../server/integration/test-support/api";
import {
  createContactRecord,
  writeContactRecord,
} from "../../../../server/integration/test-support/contacts";
import { visit } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("record overlay sheets open over contacts and companies and return to them", async ({
  account,
  client,
}) => {
  const contact = await createContactRecord(account, {
    action: "createContact",
    displayName: "Avery Chen",
  });
  const customer = await createContactRecord(account, {
    action: "createCompany",
    name: "Northstar",
  });
  await result(
    await writeContactRecord(account, {
      action: "setAffiliation",
      contactEntityId: contact.entityId,
      companyEntityId: customer.entityId,
      isPrimary: true,
    }),
  );
  const user = await client(account);
  const { page } = user;
  await page.emulateMedia({ colorScheme: "dark" });
  await visit(user, undefined, "/contacts", { recordId: contact.entityId });
  const contactSheet = page.getByRole("dialog", { name: "Contact", exact: true });
  const companySheet = page.getByRole("dialog", { name: "Company", exact: true });
  await contactSheet
    .getByRole("region", { name: "Companies", exact: true })
    .getByRole("link", { name: "Northstar", exact: true })
    .click();
  await expect(companySheet.getByRole("heading", { name: "Northstar", exact: true })).toBeVisible();
  await expect(contactSheet).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("recordId")).toBe(contact.entityId);
  expect(new URL(page.url()).searchParams.get("record")).toBe(customer.entityId);
  await page.reload();
  await expect(companySheet.getByRole("heading", { name: "Northstar", exact: true })).toBeVisible();
  await companySheet.getByRole("button", { name: "Close company", exact: true }).click();
  await expect(companySheet).toHaveCount(0);
  await expect(
    contactSheet.getByRole("heading", { name: "Avery Chen", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.has("record")).toBe(false);

  await visit(user, undefined, "/contacts", { section: "companies", recordId: customer.entityId });
  await expect(companySheet.getByRole("heading", { name: "Northstar", exact: true })).toBeVisible();
  await companySheet.getByRole("link", { name: "Avery Chen", exact: true }).click();
  await expect(
    contactSheet.getByRole("heading", { name: "Avery Chen", exact: true }),
  ).toBeVisible();
  await expect(companySheet).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("record")).toBe(contact.entityId);
  await contactSheet.getByRole("button", { name: "Close contact", exact: true }).click();
  await expect(companySheet.getByRole("heading", { name: "Northstar", exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("recordId")).toBe(customer.entityId);
});
