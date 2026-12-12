import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("editing inserts a workspace reference, canceling and saving preserve a thread, and deleting its root removes reply content", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const response = await actors.sender.request.get("/api/v1/messaging/conversations/members", {
    params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
  });
  const { data } = await response.json();
  const senderActorId = data.find(
    (item: { name: string }) => item.name === actors.sender.name,
  ).actorId;
  const original = "Review the launch plan";
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Original thread announcement",
  });
  await Promise.all([
    post(actors.member, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body: "Remove this reply when the root is deleted",
    }),
    post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: `${original} with @[person:${senderActorId}]`,
    }),
  ]);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);

  await test.step("editing a message inserts a workspace reference from the picker", async () => {
    const article = page.getByRole("article").filter({ hasText: original });
    await article.getByRole("button", { name: "More message actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Edit message", exact: true }).click();
    const field = article.getByRole("textbox", { name: "Edit message", exact: true });
    await expect(field).toBeFocused();
    await expect(field).toContainText(actors.sender.name);
    await expect(field).not.toContainText(senderActorId);
    await field.pressSequentially(` @${actors.member.name.split(" ")[0]}`);
    const option = page.getByRole("option", { name: actors.member.name, exact: true });
    await expect(option).toBeVisible();
    await option.click();
    await expect(field).toContainText(actors.member.name);
    await expect(field).toBeFocused();
    await field.press("Enter");
    await expect(field).toHaveCount(0);
    const updated = page.getByRole("article").filter({ hasText: "Edited" });
    await expect(updated).toContainText(original);
    await expect(updated).toContainText(actors.sender.name);
    await expect(updated).toContainText(actors.member.name);
  });

  const article = page.getByRole("article").filter({ hasText: "Original thread announcement" });
  const actions = article.getByRole("button", { name: "More message actions", exact: true });
  await actions.click();
  await page.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  const field = article.getByRole("textbox", { name: "Edit message", exact: true });
  await field.pressSequentially(" Discard this edit");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(article).toContainText("Original thread announcement");
  await expect(article).not.toContainText("Discard this edit");
  await expect(actions).toBeFocused();
  await actions.click();
  await page.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  await article
    .getByRole("textbox", { name: "Edit message", exact: true })
    .fill("Corrected thread announcement");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const updated = page.getByRole("article").filter({ hasText: "Corrected thread announcement" });
  await expect(updated).toContainText("Edited");
  await updated.getByRole("button", { name: /^1 reply(?:, \d+ new)?$/ }).click();
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(
    thread.getByText("Remove this reply when the root is deleted", { exact: true }),
  ).toBeVisible();
  const threadURL = page.url();
  await thread.getByRole("button", { name: "Close thread", exact: true }).click();
  await updated.getByRole("button", { name: "More message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete message", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete message?", exact: true })
    .getByRole("button", { name: "Delete message", exact: true })
    .click();
  const deleted = page.getByRole("article").filter({ hasText: "Message deleted" });
  await expect(deleted).toBeVisible();
  // Deleted rows have no actions. A saved thread link must still redact both messages.
  await expect(deleted.getByRole("button", { name: /^1 reply/ })).toHaveCount(0);
  await page.goto(threadURL);
  await expect(
    thread.getByText("Remove this reply when the root is deleted", { exact: true }),
  ).toHaveCount(0);
  await expect(thread.getByText("Message deleted", { exact: true })).toHaveCount(2);
  await page.reload();
  await expect(
    thread.getByText("Remove this reply when the root is deleted", { exact: true }),
  ).toHaveCount(0);
  await expect(thread.getByText("Message deleted", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Corrected thread announcement", { exact: true })).toHaveCount(0);
});

test("removing an internal member through the member list clears their open private conversation", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const body = `Private before removal ${channel.id}`;
  await post(actors.sender, "messaging/messages", { conversationId: channel.id, body });
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await Promise.all([visit(sender, channel.id), visit(member, channel.id)]);
  await expect(member.page.getByText(body, { exact: true })).toBeVisible();
  await sender.page.getByRole("button", { name: "Members, 2 members", exact: true }).click();
  await sender.page
    .getByRole("button", { name: `Remove ${actors.member.name}`, exact: true })
    .click();
  await sender.page
    .getByRole("dialog", { name: `Remove ${actors.member.name}?`, exact: true })
    .getByRole("button", { name: "Remove member", exact: true })
    .click();
  await expect(
    member.page.getByRole("heading", { name: "Conversation unavailable", exact: true, level: 2 }),
  ).toBeVisible();
  await expect(member.page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(conversationButton(member.page, channel.name)).toHaveCount(0);
  await expect(
    sender.page.getByRole("button", { name: "Members, 1 member", exact: true }),
  ).toBeVisible();
});
