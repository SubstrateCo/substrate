import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("stopping sharing clears a partner’s open messages without a reload", async ({
  account,
  partnerAccount,
  client,
}) => {
  const c = await conversation(account, [], [partnerAccount]);
  const body = `Remove cached partner content ${c.id}`;
  await post(account, "messaging/messages", { conversationId: c.id, body });
  const [sender, partner] = await Promise.all([client(account), client(partnerAccount)]);
  await Promise.all([visit(sender, c.id), visit(partner, c.id)]);
  await expect(partner.page.getByText(body, { exact: true })).toBeVisible();
  await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await sender.page.getByRole("menuitem", { name: "Share with organization", exact: true }).click();
  const sharing = sender.page.getByRole("dialog", { name: `Share ${c.name}`, exact: true });
  await sharing.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await sender.page
    .getByRole("dialog", {
      name: `Stop sharing with ${partnerAccount.organizationName}?`,
      exact: true,
    })
    .getByRole("button", { name: "Stop sharing", exact: true })
    .click();
  await expect(partner.page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(conversationButton(partner.page, c.name)).toHaveCount(0);
});
