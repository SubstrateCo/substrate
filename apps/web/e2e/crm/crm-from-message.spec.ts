import type { CrmFromMessageResult } from "@substrate/contracts/crm/from-message";
import type { ServiceResult } from "@substrate/contracts/result";

import { result } from "../../../server/integration/test-support/api";
import { readCrm, writeCrm } from "../../../server/integration/test-support/crm";
import { selectCrmOption } from "../test-support/crm";
import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("create CRM records from a private message only after audience consent and retain source navigation", async ({
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(account);
  const privateBody = "Private source observation: do not copy this text into CRM.";
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: privateBody,
  });
  await result(await writeCrm(account, { action: "updateSettings", defaultCurrency: "EUR" }));
  const user = await client(account);
  const { page } = user;

  async function openCreate(kind: "company" | "contact" | "deal") {
    await visit(user, channel.id);
    const source = page.getByRole("article").filter({ hasText: privateBody });
    await source.getByRole("button", { name: "More message actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Link existing records", exact: true });
    await picker.getByRole("combobox", { name: "Records", exact: true }).click();
    await picker
      .getByRole("button", { name: `Create ${kind} from this message`, exact: true })
      .click();
    const editor = page.getByRole("dialog", { name: `New ${kind}`, exact: true });
    await expect(
      editor.getByLabel(kind === "deal" ? "Title" : "Name", { exact: true }),
    ).toHaveValue("");
    await expect(
      editor.getByLabel(kind === "contact" ? "Notes" : "Summary", { exact: true }),
    ).toHaveValue("");
    return editor;
  }

  const cancelled = await openCreate("company");
  await cancelled.getByLabel("Name", { exact: true }).fill("Cancelled source company");
  await cancelled.getByRole("button", { name: "Create company", exact: true }).click();
  const consent = page.getByRole("dialog", {
    name: "Create company from this message?",
    exact: true,
  });
  await expect(consent).toContainText("this record’s readers");
  await consent.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Link existing records", exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(
    await result(await readCrm(account, "companies", { search: "Cancelled source company" })),
  ).toEqual([]);

  let createdAccountId = "";
  for (const kind of ["company", "contact", "deal"] as const) {
    const editor = await openCreate(kind);
    const name = `Reviewed source ${kind}`;
    await editor.getByLabel(kind === "deal" ? "Title" : "Name", { exact: true }).fill(name);
    if (kind === "deal") {
      await selectCrmOption(page, "Company", "Reviewed source company");
      await expect(editor.getByLabel("Currency", { exact: true })).toHaveValue("EUR");
      await expect(editor.getByRole("combobox", { name: "Stage", exact: true })).toContainText(
        "Qualification",
      );
    }
    await editor.getByRole("button", { name: `Create ${kind}`, exact: true }).click();
    const confirmation = page.getByRole("dialog", {
      name: `Create ${kind} from this message?`,
      exact: true,
    });
    await expect(confirmation).toContainText("private message stays separately restricted");
    // A contact has its own endpoint; companies and deals are made through the CRM one.
    const endpoint =
      kind === "contact" ? "/api/v1/contacts/from-message" : "/api/v1/crm/from-message";
    const saving = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === endpoint && response.request().method() === "POST",
    );
    await confirmation
      .getByRole("button", { name: `Create ${kind} and save source`, exact: true })
      .click();
    const response = await saving;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({
      messageId: message.id,
      ...(kind !== "contact" && { kind }),
      consentToRecordAudience: true,
      associate: false,
    });
    const saved: ServiceResult<CrmFromMessageResult> = await response.json();
    if (!saved.success) throw new Error("Creating a CRM record from the message failed.");
    const created = saved.data;
    expect(created.entityType).toBe(kind);
    if (kind === "company") createdAccountId = created.entityId;
    await expect(confirmation).toHaveCount(0);
    if (kind === "deal")
      await visit(user, undefined, "/crm", { section: "deals", recordId: created.entityId });
    else
      await visit(user, undefined, "/contacts", {
        section: kind === "contact" ? "people" : "companies",
        recordId: created.entityId,
      });
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    const discussion = page
      .getByRole("region", { name: "Related discussions", exact: true })
      .locator(`a[href*="messageId=${message.id}"]`);
    await expect(discussion).toBeVisible();
    await discussion.click();
    await expect(
      page
        .getByRole("complementary", { name: "Thread", exact: true })
        .getByText(privateBody, { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Opened from", exact: true })
      .getByRole("link", { name, exact: true })
      .click();
    const label = { company: "Company", contact: "Contact", deal: "Deal" }[kind];
    await expect(
      page
        .getByRole("dialog", { name: label, exact: true })
        .getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/messages");
  }
  const accountRecord = await result<{ company: { summary: string } }>(
    await readCrm(account, "company", { entityId: createdAccountId }),
  );
  expect(accountRecord.company.summary).toBe("");
});

test("retrying after a lost creation response keeps the same request ID and one record", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Private source for a retry",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  await page
    .getByRole("article")
    .filter({ hasText: "Private source for a retry" })
    .getByRole("button", { name: "More message actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Link existing records", exact: true });
  await picker.getByRole("combobox", { name: "Records", exact: true }).click();
  await picker
    .getByRole("button", { name: "Create company from this message", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "New company", exact: true });
  await editor.getByLabel("Name", { exact: true }).fill("Retry-safe source business");
  await editor.getByRole("button", { name: "Create company", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "Create company from this message?",
    exact: true,
  });
  const requests: { requestId: string }[] = [];
  await page.route("**/api/v1/crm/from-message", async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort("failed");
    } else await route.continue();
  });
  await confirmation
    .getByRole("button", { name: "Create company and save source", exact: true })
    .click();
  await expect(
    confirmation.getByRole("button", { name: "Create company and save source", exact: true }),
  ).toBeEnabled();
  await expect(
    confirmation.getByText("Couldn’t reach the server. Check your connection and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await confirmation
    .getByRole("button", { name: "Create company and save source", exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]!.requestId).toBe(requests[0]!.requestId);
  const records = await result<{ entityId: string }[]>(
    await readCrm(account, "companies", { search: "Retry-safe source business" }),
  );
  expect(records).toHaveLength(1);
});
