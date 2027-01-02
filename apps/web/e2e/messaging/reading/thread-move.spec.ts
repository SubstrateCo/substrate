import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("reply badges follow a move and a remote read while the channel stays open", async ({
  actors: { sender, member },
  client,
}) => {
  const { id: conversationId } = await conversation(sender, [member.email]);
  const topic = (body: string) =>
    post<{ id: string }>(member, "messaging/messages", { conversationId, body });
  const source = await topic("Original topic");
  const destination = await topic("Destination topic");
  const reply = (body: string) =>
    post<{ id: string }>(sender, "messaging/messages", {
      conversationId,
      threadId: source.id,
      body,
    });
  const remaining = await reply("Stays here");
  const moved = await reply("Moves to destination");
  const reader = await client(member);
  await visit(reader, conversationId, "/messages");
  const log = reader.page.getByRole("log", { name: "Messages", exact: true });
  const replies = (text: string) =>
    log
      .getByRole("article")
      .filter({ hasText: text })
      .getByRole("button", { name: /^\d+ repl/ });
  const original = replies("Original topic");
  const target = replies("Destination topic");
  await expect(original).toHaveAccessibleName("2 replies, 2 new");
  const transfer = await sender.request.post("/api/v1/messaging/messages/move", {
    data: {
      organizationId: sender.organizationId,
      conversationId,
      messageId: moved.id,
      threadId: destination.id,
    },
  });
  expect(transfer.ok()).toBe(true);
  await expect(original).toHaveAccessibleName("1 reply, 1 new");
  await expect(target).toHaveAccessibleName("1 reply, 1 new");
  const read = await member.request.post("/api/v1/messaging/read", {
    data: {
      organizationId: member.organizationId,
      conversationId,
      threadId: source.id,
      messageId: remaining.id,
    },
  });
  expect(read.ok()).toBe(true);
  await expect(original).toHaveAccessibleName("1 reply");
  await expect(target).toHaveAccessibleName("1 reply, 1 new");
});

test("an open thread linked to its reply follows repeated moves without freezing", async ({
  actors,
  client,
}) => {
  test.setTimeout(30_000);
  const source = await conversation(actors.sender, [actors.member.email]);
  const destination = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: source.id,
    body: "Message staying in the source",
  });
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: source.id,
    body: "Thread moving to another channel",
  });
  const { id: messageId } = await post<{ id: string }>(actors.member, "messaging/messages", {
    conversationId: source.id,
    threadId: root.id,
    body: "Reply that must follow the thread",
  });
  const user = await client(actors.member);
  const errors: string[] = [];
  user.page.on("pageerror", (error) => errors.push(error.message));
  await visit(user, source.id, "/messages", { messageId });
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  const reply = thread.getByText("Reply that must follow the thread", { exact: true });
  await expect(reply).toBeVisible();
  for (const channel of [destination, source, destination]) {
    const moved = await actors.sender.request.post("/api/v1/messaging/messages/move", {
      data: {
        organizationId: actors.sender.organizationId,
        messageId: root.id,
        conversationId: channel.id,
      },
    });
    expect(moved.ok()).toBe(true);
    await expect(user.page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
    await expect(user.page).toHaveURL(new RegExp(`messageId=${messageId}`));
    await expect(reply).toBeVisible();
  }
  const editor = thread.getByRole("textbox", { name: "Reply in thread", exact: true });
  await editor.fill("Still usable after repeated moves");
  await editor.press("Enter");
  const sent = thread
    .getByRole("article")
    .getByText("Still usable after repeated moves", { exact: true });
  await expect(sent).toBeVisible();
  await visit(user, source.id, "/messages", { messageId });
  await expect(user.page).toHaveURL(new RegExp(`conversationId=${destination.id}`));
  await expect(sent).toBeVisible();
  expect(errors).toEqual([]);
});
