import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("Back after sign-out cannot restore private messages", async ({
  partnerAccount,
  client,
  freshSession,
}) => {
  const account = await freshSession(partnerAccount);
  const channel = await conversation(account);
  const body = `Private session ${channel.id}`;
  await post(account, "messaging/messages", { conversationId: channel.id, body });
  const signedIn = await client(account);
  await visit(signedIn, channel.id);
  await expect(signedIn.page.getByText(body, { exact: true })).toBeVisible();
  await signedIn.page
    .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
    .click();
  await signedIn.page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(signedIn.page).toHaveURL(/\/login/);
  await signedIn.page.goBack();
  await expect(signedIn.page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(signedIn.page.getByText(body, { exact: true })).toHaveCount(0);
});
