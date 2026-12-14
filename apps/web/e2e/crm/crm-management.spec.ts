import type { CrmAccessWrite, CrmExport } from "@substrate/contracts/crm/input";

import { result } from "../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../server/integration/test-support/crm";
import { visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

async function managedRecord(actor: Actor, kind: CrmExport["kind"]) {
  const name = `Managed ${kind} ${crypto.randomUUID()}`;
  if (kind === "companies")
    return { ...(await createCrm(actor, { action: "createCompany", name })), name };
  if (kind === "contacts")
    return { ...(await createCrm(actor, { action: "createContact", displayName: name })), name };
  const account = await createCrm(actor, { action: "createCompany", name: "Private customer" });
  const stages = await result<{ id: string }[]>(await readCrm(actor, "pipeline"));
  return {
    ...(await createCrm(actor, {
      action: "createDeal",
      title: name,
      companyEntityId: account.entityId,
      stageId: stages[0]!.id,
    })),
    name,
  };
}

function managementWrite(page: Page, action: CrmAccessWrite["action"]) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/crm/mutations" &&
      response.request().method() === "POST" &&
      response.request().postDataJSON()?.action === action,
  );
}

async function openTool(page: Page, name: string) {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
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

async function choosePerson(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Person", exact: true }).click();
  await page.getByLabel("Search people", { exact: true }).fill(name);
  await page.getByRole("option").filter({ hasText: name }).click();
}

test("members edit contacts and companies without management, and a creator who removes their own access sees only the unavailable state", async ({
  actors,
  client,
}) => {
  const [owner, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await test.step("a member edits a contact or company without sharing, and neither offers management", async () => {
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

  await test.step("a creator who removes their own access closes management and sees only the unavailable state", async () => {
    const user = member;
    const record = await managedRecord(actors.member, "deals");
    await visit(user, undefined, "/crm", { section: "deals", recordId: record.entityId });
    await openTool(user.page, "Share");
    await user.page
      .getByRole("combobox", { name: "Add people", exact: true })
      .fill(actors.sender.name);
    await user.page.getByRole("option").filter({ hasText: actors.sender.name }).click();
    await user.page.getByRole("combobox", { name: "Access", exact: true }).click();
    await user.page.getByRole("option", { name: "Can manage access", exact: true }).click();
    const shared = managementWrite(user.page, "share");
    await user.page.getByRole("button", { name: "Review access", exact: true }).click();
    await user.page
      .getByRole("dialog", { name: "Change access?", exact: true })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    expect((await shared).status()).toBe(200);
    const ownGrant = user.page
      .getByRole("list", { name: "People with access", exact: true })
      .getByRole("listitem")
      .filter({ hasText: actors.member.name });
    await ownGrant.hover();
    await ownGrant
      .getByRole("button", { name: `Remove ${actors.member.name}’s access`, exact: true })
      .click();
    const revoked = managementWrite(user.page, "revoke");
    await user.page.getByRole("button", { name: "Remove access", exact: true }).click();
    expect((await revoked).status()).toBe(200);
    await expect(user.page.getByRole("dialog")).toHaveCount(1);
    await expect(user.page.getByRole("dialog", { name: "Deal", exact: true })).toBeVisible();
    await expect(
      user.page.getByRole("heading", { name: "Record unavailable", exact: true }),
    ).toBeVisible();
    await expect(user.page.getByRole("heading", { name: record.name, exact: true })).toHaveCount(0);
  });
});

test("an owner shares, revokes and reassigns private deals, and reassignment never silently grants access", async ({
  actors,
  client,
}) => {
  const [owner, reader] = await Promise.all([client(actors.sender), client(actors.member)]);
  await test.step("an owner shares and revokes a private deal through its detail", async () => {
    const record = await managedRecord(actors.sender, "deals");
    const search = { section: "deals", recordId: record.entityId };
    await visit(owner, undefined, "/crm", search);
    await openTool(owner.page, "Share");
    const sharing = owner.page.getByRole("dialog", { name: `Share ${record.name}`, exact: true });
    await sharing
      .getByRole("combobox", { name: "Add people", exact: true })
      .fill(actors.member.name);
    await owner.page.getByRole("option").filter({ hasText: actors.member.name }).click();
    await captureScreenshot(owner.page, "sharing-deal-selected");
    await sharing.getByRole("button", { name: "Review access", exact: true }).click();
    const shared = managementWrite(owner.page, "share");
    await owner.page
      .getByRole("dialog", { name: "Change access?", exact: true })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    expect((await shared).status()).toBe(200);
    await expect(sharing.getByRole("list", { name: "People with access" })).toContainText(
      actors.member.name,
    );
    await captureScreenshot(owner.page, "sharing-deal-access");
    await sharing.getByRole("button", { name: "Close", exact: true }).click();
    await expect(sharing).toHaveCount(0);

    await visit(reader, undefined, "/crm", search);
    await expect(
      reader.page.getByRole("heading", { name: record.name, exact: true }),
    ).toBeVisible();
    await expectNoTools(reader.page, ["Share", "Change owner"]);

    await openTool(owner.page, "Share");
    const grants = sharing.getByRole("list", { name: "People with access", exact: true });
    const member = grants.getByRole("listitem").filter({ hasText: actors.member.name });
    await expect(member).toContainText("Can view");
    await member.hover();
    await member
      .getByRole("button", { name: `Remove ${actors.member.name}’s access`, exact: true })
      .click();
    const confirm = owner.page.getByRole("dialog", {
      name: "Remove direct access?",
      exact: true,
    });
    const revoked = managementWrite(owner.page, "revoke");
    await confirm.getByRole("button", { name: "Remove access", exact: true }).click();
    expect((await revoked).status()).toBe(200);
    await expect(confirm).toHaveCount(0);
    await reader.page.reload();
    await expect(
      reader.page.getByRole("heading", { name: "Record unavailable", exact: true }),
    ).toBeVisible();
    await expect(reader.page.getByRole("heading", { name: record.name, exact: true })).toHaveCount(
      0,
    );
  });

  await test.step("deal reassignment requires existing access by default and never silently grants it", async () => {
    const record = await managedRecord(actors.sender, "deals");
    await visit(owner, undefined, "/crm", { section: "deals", recordId: record.entityId });
    await owner.page.getByRole("button", { name: "More actions", exact: true }).click();
    await owner.page.getByRole("menuitem", { name: "Change owner", exact: true }).click();
    const editor = owner.page.getByRole("dialog", { name: `Reassign ${record.name}`, exact: true });
    await choosePerson(owner.page, actors.member.name);
    await expect(
      editor.getByRole("radio", { name: "Do not reassign without existing access", exact: true }),
    ).toBeChecked();
    const rejected = managementWrite(owner.page, "assignOwner");
    await editor.getByRole("button", { name: "Reassign responsibility", exact: true }).click();
    const failure = await rejected;
    expect(failure.status()).toBe(400);
    expect(failure.request().postDataJSON()).toMatchObject({
      accessDecision: "require_existing_access",
      expectedVersion: 1,
    });
    await expect(editor).toBeVisible();
    await editor
      .getByRole("radio", { name: "Reassign and keep access restricted", exact: true })
      .click();
    await expect(editor).toContainText("No access will be granted.");
    const saved = managementWrite(owner.page, "assignOwner");
    await editor.getByRole("button", { name: "Reassign responsibility", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(editor).toHaveCount(0);
    await expect(owner.page.getByRole("complementary", { name: "Record details" })).toContainText(
      actors.member.name,
    );

    const search = new URLSearchParams({
      workspaceId: actors.member.organizationId,
      section: "deals",
      recordId: record.entityId,
    });
    await reader.page.goto(`/crm?${search}`);
    await expect(
      reader.page.getByRole("heading", { name: "Record unavailable", exact: true }),
    ).toBeVisible();
    await expect(reader.page.getByText(record.name, { exact: true })).toHaveCount(0);
    await expect(reader.page.getByRole("complementary", { name: "Record details" })).toHaveCount(0);
    for (const name of ["Share", "Change owner", "Edit", "Archive"])
      await expect(reader.page.getByRole("button", { name, exact: true })).toHaveCount(0);
    await expect(
      reader.page.getByRole("dialog", { name: `Reassign ${record.name}`, exact: true }),
    ).toHaveCount(0);
  });
});
