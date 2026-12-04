import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("conversation opening follows the device preference and keeps unread navigation available", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const { sender, member } = actors;
  const channel = await conversation(sender, [member.email]);
  const quiet = await conversation(sender, [member.email]);
  const say = (conversationId: string, body: string) =>
    post<{ id: string }>(sender, "messaging/messages", { conversationId, body });
  let read = "";
  for (let index = 1; index <= 10; index += 1)
    read = (await say(channel.id, `Earlier message ${index}`)).id;
  const marked = await member.request.post("/api/v1/messaging/read", {
    data: { organizationId: member.organizationId, conversationId: channel.id, messageId: read },
  });
  expect(marked.ok()).toBe(true);
  for (let index = 1; index <= 32; index += 1) await say(channel.id, `Unread message ${index}`);

  const reader = await client(member);
  const { page } = reader;
  await visit(reader, quiet.id);
  const row = conversationButton(page, channel.name);
  await expect(row.getByLabel("32 unread messages", { exact: true })).toBeVisible();
  await row.click();
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const message = (body: string) => log.getByText(body, { exact: true });
  const divider = log.getByRole("separator", { name: "New messages", exact: true });
  await expect(divider).toBeInViewport();
  await expect(message("Unread message 1")).toBeInViewport();
  await expect(message("Unread message 32")).not.toBeInViewport();

  await page.goto(`/settings/user/preferences?workspaceId=${member.organizationId}`);
  const opening = page.getByRole("radiogroup", {
    name: "When opening a conversation",
    exact: true,
  });
  const firstUnread = opening.getByRole("radio", { name: "First unread", exact: true });
  const latest = opening.getByRole("radio", { name: "Latest", exact: true });
  await expect(firstUnread).toBeChecked();
  await latest.click();
  await expect(latest).toBeChecked();
  await page.reload();
  await expect(latest).toBeChecked();

  await visit(reader, quiet.id);
  await expect(row.getByLabel("32 unread messages", { exact: true })).toBeVisible();
  await row.click();
  await expect(message("Unread message 32")).toBeInViewport();
  await expect(divider).not.toBeInViewport();
  await expect(row.getByLabel(/unread/)).toHaveCount(0);
  await page.getByRole("button", { name: "Jump to first unread", exact: true }).click();
  await expect(divider).toBeInViewport();
  await expect(message("Unread message 1")).toBeInViewport();
  await expect(message("Unread message 32")).not.toBeInViewport();
  await page.getByRole("button", { name: "Jump to latest", exact: true }).click();
  await expect(message("Unread message 32")).toBeInViewport();
  await page.getByRole("button", { name: "Jump to first unread", exact: true }).click();
  await expect(divider).toBeInViewport();

  await say(channel.id, "Arrives while reading earlier messages");
  await expect(message("Arrives while reading earlier messages")).toBeAttached();
  await expect(divider).toHaveCount(1);
  await expect(divider).toBeInViewport();
  await expect(message("Unread message 1")).toBeInViewport();
  await expect(message("Arrives while reading earlier messages")).not.toBeInViewport();
  await page.getByRole("button", { name: "New messages", exact: true }).click();
  await expect(message("Arrives while reading earlier messages")).toBeInViewport();
  await expect(row.getByLabel(/unread/)).toHaveCount(0);

  await conversationButton(page, quiet.name).click();
  await row.click();
  await expect(message("Arrives while reading earlier messages")).toBeInViewport();

  await page.goto(`/settings/user/preferences?workspaceId=${member.organizationId}`);
  await expect(latest).toBeChecked();
  await firstUnread.click();
  await expect(firstUnread).toBeChecked();
  for (let index = 1; index <= 32; index += 1)
    await say(quiet.id, `Another unread message ${index}`);
  await visit(reader, channel.id);
  const quietRow = conversationButton(page, quiet.name);
  await expect(quietRow.getByLabel("32 unread messages", { exact: true })).toBeVisible();
  await quietRow.click();
  await expect(divider).toBeInViewport();
  await expect(message("Another unread message 1")).toBeInViewport();
  await expect(message("Another unread message 32")).not.toBeInViewport();
});
