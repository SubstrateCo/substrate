import { conversation, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("reloading after a lost send response restores the draft and retrying creates no duplicate", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  const text = `Lost response ${channel.id}`;
  const committed = Promise.withResolvers<number>();
  await page.route("**/api/v1/messaging/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    committed.resolve(response.status());
    await route.abort("failed");
  });
  await editor.fill(text);
  await editor.press("Enter");
  expect(await committed.promise).toBeLessThan(300);
  await page.unroute("**/api/v1/messaging/messages");
  await page.reload();
  await expect(editor).toHaveText(text);
  await editor.press("Enter");
  await expect(editor).toBeEmpty();
  const response = await actors.sender.request.get("/api/v1/messaging/messages", {
    params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  expect(data.map((message: { body: string }) => message.body)).toEqual([text]);
});
