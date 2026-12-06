import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect } from "@playwright/test";

test("conversation opening follows the device preference and keeps unread navigation available", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const { sender, member } = actors;
  const channel = await conversation(sender, [member.email]);
  const quiet = await conversation(sender, [member.email]);
  // Channel chatter badges a number only at the "all" level; the default level only bolds the name.
  for (const { id } of [channel, quiet]) {
    const level = await member.request.patch(
      `/api/v1/notifications/preferences/conversations/${id}`,
      { data: { organizationId: member.organizationId, level: "all" } },
    );
    expect(level.ok()).toBe(true);
  }
  const say = (conversationId: string, body: string) =>
    post<{ id: string }>(sender, "messaging/messages", { conversationId, body });
  // The first and last unread messages keep their places; the ones between land in any order.
  const unread = async (conversationId: string, prefix: string) => {
    await say(conversationId, `${prefix} 1`);
    await postAll(sender, { conversationId }, numbered(prefix, 2, 32));
    await say(conversationId, `${prefix} 32`);
  };
  await postAll(sender, { conversationId: channel.id }, numbered("Earlier message", 1, 10));
  const read = (await say(channel.id, "Earlier message 10")).id;
  const marked = await member.request.post("/api/v1/messaging/read", {
    data: { organizationId: member.organizationId, conversationId: channel.id, messageId: read },
  });
  expect(marked.ok()).toBe(true);
  await unread(channel.id, "Unread message");

  const reader = await client(member);
  const { page } = reader;
  await visit(reader, quiet.id);
  const row = conversationButton(page, channel.name);
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const message = (body: string) => log.getByText(body, { exact: true });
  const divider = log.getByRole("separator", { name: "New messages", exact: true });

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
  await unread(quiet.id, "Another unread message");
  await visit(reader, channel.id);
  const quietRow = conversationButton(page, quiet.name);
  await expect(quietRow.getByLabel("32 unread messages", { exact: true })).toBeVisible();
  await quietRow.click();
  await expect(divider).toBeInViewport();
  await expect(message("Another unread message 1")).toBeInViewport();
  await expect(message("Another unread message 32")).not.toBeInViewport();
});
