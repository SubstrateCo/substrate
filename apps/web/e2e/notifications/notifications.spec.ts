import { acceptCollaboration, conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("groups replies, preserves unread state while reviewing, and opens the exact source", async ({
  actors,
  account,
  client,
}) => {
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Launch checklist",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "The updated checklist is ready.",
  });
  const latest = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Please review the final release checklist.",
  });
  const user = await client(account);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = user.page.getByRole("list", { name: "Notification activity" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("2 new updates");
  await list.getByRole("button", { name: /Please review the final release checklist/ }).click();
  const detail = user.page.getByRole("region", { name: "Inbox detail", exact: true });
  const events = detail.getByRole("list", { name: "Group events" });
  await expect(events.getByRole("listitem")).toHaveCount(2);
  const unread = await account.request.get("/api/v1/context/notifications/unread", {
    params: { organizationId: account.organizationId },
  });
  expect((await unread.json()).data).toEqual({ unread: true });
  await expect(events.locator(`a[href*="messageId=${latest.id}"]`)).toContainText("Please review");
  await detail.getByRole("link", { name: "Open conversation", exact: true }).click();
  await expect(
    user.page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByText("Please review the final release checklist.", { exact: true }),
  ).toBeVisible();
});

test("read, undo, unread filters and reload use persisted group state", async ({
  actors,
  account,
  client,
}) => {
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Design handoff",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "The updated screens are ready.",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = page.getByRole("list", { name: "Notification activity" });
  await list.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await page.getByRole("button", { name: "Show all updates", exact: true }).click();
  await list.getByRole("button", { name: "Mark as unread", exact: true }).click();
  await expect(list.getByRole("button", { name: "Mark as read", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
});

test("mark all clears unread groups beyond the loaded page", async ({
  actors,
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(actors.sender, [account.email], [account]);
  for (let index = 0; index < 21; index++) {
    const root = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: channel.id,
      body: `Review ${index + 1}`,
    });
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body: `Update ${index + 1}`,
    });
  }
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = page.getByRole("list", { name: "Notification activity" });
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await page.getByRole("button", { name: "Show older", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(21);
  await page.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  const unread = await account.request.get("/api/v1/context/notifications/unread", {
    params: { organizationId: account.organizationId },
  });
  expect((await unread.json()).data).toEqual({ unread: false });
});

test("type filters keep unrelated updates out of the list", async ({ actors, account, client }) => {
  const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [account.email],
    shareHistory: true,
  });
  await acceptCollaboration(account, dm.id);
  await post(actors.sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the launch plan.",
  });
  const user = await client(account);
  await visit(user, undefined, "/notifications");
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  await user.page.getByRole("combobox", { name: "Update type", exact: true }).click();
  await user.page.getByRole("option", { name: "Mentions", exact: true }).click();
  await user.page.keyboard.press("Escape");
  await expect(user.page.getByRole("heading", { name: "No matching updates" })).toBeVisible();
  await expect(
    user.page.getByRole("button", { name: "Mark all as read", exact: true }),
  ).toBeEnabled();
});

test("an access failure removes cached update details instead of showing stale private content", async ({
  actors,
  account,
  client,
}) => {
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Private review",
  });
  const body = "Private customer terms to review.";
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body,
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  await page
    .getByRole("list", { name: "Notification activity" })
    .getByRole("button", { name: `${body}, unread`, exact: true })
    .click();
  const detail = page.getByRole("region", { name: "Inbox detail", exact: true });
  await expect(detail.getByText(body, { exact: true })).toBeVisible();
  await page.route("**/api/v1/context/notifications/groups?**", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        error: { code: "FORBIDDEN", message: "Access removed" },
      }),
    }),
  );
  await detail.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Updates unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(detail).toHaveCount(0);
});
