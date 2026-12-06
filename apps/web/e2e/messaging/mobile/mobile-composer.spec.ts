import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("Return on a phone inserts a new line instead of sending the message", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });

  await editor.fill("first line");
  await editor.press("Enter");

  await expect(editor.locator("p")).toHaveCount(2);
  await expect(page.getByRole("article")).toHaveCount(0);

  await editor.pressSequentially("second line");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(editor).toBeEmpty();

  const response = await account.request.get("/api/v1/messaging/messages", {
    params: { organizationId: account.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  expect(data.map((message: { body: string }) => message.body)).toEqual([
    "first line\nsecond line",
  ]);
});
