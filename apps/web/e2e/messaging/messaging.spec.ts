import {
  conversationButton,
  expectChange,
  send,
  sharePartnerChannel,
  test,
  visit,
} from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a shared channel delivers live messages both ways across organizations", async ({
  account,
  partnerAccount,
  client,
}) => {
  const [sender, partner] = await Promise.all([client(account), client(partnerAccount)]);
  await Promise.all([visit(sender), visit(partner)]);
  const name = `partner-${crypto.randomUUID()}`;
  await sender.page
    .getByRole("complementary", { name: "Conversations", exact: true })
    .getByRole("button", { name: "Create channel or section", exact: true })
    .click();
  const dialog = sender.page.getByRole("dialog", { name: "New channel", exact: true });
  await dialog.getByLabel("Channel name", { exact: true }).fill(name);
  await dialog.getByLabel("Make this channel private", { exact: true }).check();
  const created = sender.page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/messaging/conversations" &&
      response.request().method() === "POST",
  );
  const [response] = await Promise.all([
    created,
    dialog.getByRole("button", { name: "Create channel", exact: true }).click(),
  ]);
  expect(response.ok()).toBe(true);
  const { data: channel } = await response.json();
  await sharePartnerChannel(account, partnerAccount, channel.id);
  await expect(sender.page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  const partnerSince = partner.events.length;
  const outgoing = `Across organizations ${channel.id}`;
  await sender.page
    .getByRole("region", { name: "Partner channels", exact: true })
    .getByRole("button", { name: /^Partner channels/ })
    .click();
  await conversationButton(sender.page, name).click();
  await send(sender.page, outgoing);
  await conversationButton(partner.page, name).click();
  await expect(partner.page.getByText(outgoing, { exact: true })).toBeVisible();
  await expectChange(partner, partnerSince, "messaging", channel.id);
  await expect(
    partner.page
      .getByRole("article")
      .filter({ hasText: outgoing })
      .getByText("External", { exact: true }),
  ).toBeVisible();
  const senderSince = sender.events.length;
  const reply = `Partner reply ${channel.id}`;
  await send(partner.page, reply);
  await expect(sender.page.getByText(reply, { exact: true })).toBeVisible();
  await expectChange(sender, senderSince, "messaging", channel.id);
  await expect(
    sender.page
      .getByRole("article")
      .filter({ hasText: reply })
      .getByText("External", { exact: true }),
  ).toBeVisible();
});
