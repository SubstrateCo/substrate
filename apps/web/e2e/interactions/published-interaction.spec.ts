import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

function savedInteraction(page: Page, action: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/context/interactions/mutations" &&
      response.request().method() === "POST" &&
      response.request().postDataJSON()?.action === action,
  );
}

test("members correct a published interaction without gaining owner actions", async ({
  actors,
  client,
}) => {
  const user = await client(actors.member);

  const account = actors.sender;
  const contact = await createContactRecord(account, {
    action: "createContact",
    displayName: "Publication correction",
  });
  const channel = await conversation(account);
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "The pilot includes twenty seats.",
  });
  await createContactRecord(account, {
    action: "publishInteraction",
    participants: [contact.entityId],
    messageId: message.id,
    kind: "message",
    occurredAt: "2026-11-12T12:00:00Z",
    summary: "Incorrect: two hundred seats",
    consentToContactAudience: true,
  });
  await visit(user, undefined, "/contacts", { recordId: contact.entityId });
  const history = user.page.getByRole("region", { name: "Interaction history", exact: true });
  await expect(
    user.page.getByText("The pilot includes twenty seats.", { exact: true }),
  ).toHaveCount(0);
  const row = history.getByRole("listitem").filter({ hasText: "Incorrect: two hundred seats" });
  await row.hover();
  await row.getByRole("button", { name: "Edit interaction", exact: true }).click();
  const editor = user.page.getByRole("dialog", { name: "Edit interaction", exact: true });
  await editor.getByLabel("Summary", { exact: true }).fill("Corrected: twenty seats");
  const saved = savedInteraction(user.page, "updateInteraction");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await user.page.reload();
  await expect(
    user.page.getByText("The pilot includes twenty seats.", { exact: true }),
  ).toHaveCount(0);
  const corrected = history.getByRole("listitem").filter({ hasText: "Corrected: twenty seats" });
  await expect(corrected).toBeVisible();
  await corrected.hover();
  await expect(
    corrected.getByRole("button", { name: "Delete interaction", exact: true }),
  ).toHaveCount(0);

  const owner = await client(account);
  await visit(owner, undefined, "/contacts", { recordId: contact.entityId });
  const ownerHistory = owner.page.getByRole("region", {
    name: "Interaction history",
    exact: true,
  });
  const ownerRow = ownerHistory
    .getByRole("listitem")
    .filter({ hasText: "Corrected: twenty seats" });
  await ownerRow.hover();
  await ownerRow.getByRole("button", { name: "Delete interaction", exact: true }).click();
  const confirm = owner.page.getByRole("dialog", { name: "Delete interaction?", exact: true });
  const removed = savedInteraction(owner.page, "deleteInteraction");
  await confirm.getByRole("button", { name: "Delete interaction", exact: true }).click();
  expect((await removed).status()).toBe(200);
  await expect(ownerHistory.getByText("Corrected: twenty seats", { exact: true })).toHaveCount(0);
  // An empty history leaves the panel; its New interaction action moves to the add bar.
  await expect(ownerHistory).toHaveCount(0);
  await expect(
    owner.page.getByRole("button", { name: "New interaction", exact: true }),
  ).toBeVisible();
});
