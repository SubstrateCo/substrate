import type { ContactsExport } from "@substrate/contracts/contacts/records";

import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { visit, type Actor } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

async function managedRecord(actor: Actor, kind: ContactsExport["kind"]) {
  const name = `Managed ${kind} ${crypto.randomUUID()}`;
  if (kind === "companies")
    return { ...(await createContactRecord(actor, { action: "createCompany", name })), name };
  return {
    ...(await createContactRecord(actor, { action: "createContact", displayName: name })),
    name,
  };
}

async function expectNoTools(page: Page, names: string[]) {
  const more = page.getByRole("button", { name: "More actions", exact: true });
  if (!(await more.count())) return;
  await more.click();
  await expect(page.getByRole("menu")).toBeVisible();
  for (const name of names)
    await expect(page.getByRole("menuitem", { name, exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
}

test("members can edit contacts and companies without management privileges", async ({
  actors,
  client,
}) => {
  const [owner, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  for (const [kind, section] of [
    ["contacts", "people"],
    ["companies", "companies"],
  ] as const) {
    const record = await managedRecord(actors.sender, kind);
    const search = { section, recordId: record.entityId };
    for (const user of [owner, member]) {
      await visit(user, undefined, "/contacts", search);
      await expect(
        user.page.getByRole("heading", { name: record.name, exact: true }),
      ).toBeVisible();
      await expect(user.page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      await expectNoTools(user.page, ["Share", "Change owner"]);
    }
  }
});
