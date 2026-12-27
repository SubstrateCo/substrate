import { numbered, postAll } from "../messaging/seed-messages";
import { post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a standalone DM notification locates its message in chat instead of opening an empty thread", async ({
  actors,
  client,
}) => {
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Before the notification",
  });
  const message = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Find this standalone message",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "After the notification",
  });
  await postAll(actors.member, { conversationId: dm.id }, numbered("Later DM", 1, 60));
  const user = await client(actors.member);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = user.page.getByRole("region", { name: "Notification activity" });
  await list.locator(`a[href*="messageId=${message.id}"]`).click();
  await expect(user.page.getByRole("complementary", { name: "Thread", exact: true })).toHaveCount(
    0,
  );
  const log = user.page.getByRole("log", { name: "Messages", exact: true });
  await expect(log.getByText("Find this standalone message", { exact: true })).toBeInViewport();
  await expect(log.getByText("Before the notification", { exact: true })).toBeAttached();
  await expect(log.getByText("After the notification", { exact: true })).toBeAttached();
});

test("a DM root notification with one reply opens its existing thread", async ({
  actors,
  client,
}) => {
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "An existing DM thread",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    threadId: root.id,
    body: "The first reply",
  });
  const user = await client(actors.member);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  await user.page.getByRole("button", { name: "Show all 2 updates", exact: true }).click();
  await user.page
    .getByRole("list", { name: "Group events", exact: true })
    .locator(`a[href*="messageId=${root.id}"]`)
    .click();
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread.getByText("An existing DM thread", { exact: true })).toBeVisible();
  await expect(thread.getByText("The first reply", { exact: true })).toBeVisible();
});

test("a reply notification locates the reply in its parent thread beyond the latest page", async ({
  historyActors: actors,
  client,
}) => {
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Parent of the notified reply",
  });
  const reply = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    threadId: root.id,
    body: "Find this reply",
  });
  await postAll(
    actors.member,
    { conversationId: dm.id, threadId: root.id },
    numbered("Later reply", 1, 60),
  );
  const user = await client(actors.member);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  await user.page
    .getByRole("region", { name: "Notification activity" })
    .locator(`a[href*="messageId=${reply.id}"]`)
    .click();
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread.getByText("Parent of the notified reply", { exact: true })).toBeAttached();
  await expect(thread.getByText("Find this reply", { exact: true })).toBeInViewport();
  await expect(thread.getByRole("status").filter({ hasText: "No replies yet" })).toHaveCount(0);
});

test("opening a notification does not prevent explicitly starting its thread or returning to chat", async ({
  actors,
  client,
}) => {
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Start a thread from this notification",
  });
  const user = await client(actors.member);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  await user.page
    .getByRole("region", { name: "Notification activity" })
    .locator(`a[href*="messageId=${root.id}"]`)
    .click();
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread).toHaveCount(0);
  const article = user.page.getByRole("article").filter({
    hasText: "Start a thread from this notification",
  });
  await article.hover();
  await article.getByRole("button", { name: "Reply in thread", exact: true }).click();
  await expect(thread.getByRole("textbox", { name: "Reply in thread", exact: true })).toBeVisible();
  await expect(
    thread.getByText("Start a thread from this notification", { exact: true }),
  ).toBeVisible();
  await user.page.goBack();
  await expect(user.page).toHaveURL(/messageView=auto/);
  await expect(thread).toHaveCount(0);
  await user.page.goForward();
  await expect(thread.getByRole("textbox", { name: "Reply in thread", exact: true })).toBeVisible();
});
