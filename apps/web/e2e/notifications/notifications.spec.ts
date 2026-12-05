import { acceptCollaboration, conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("groups replies, preserves unread state while expanding, and opening the source reads it", async ({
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
  const updatesTab = user.page.getByRole("tab", { name: "Updates", exact: true });
  await expect(user.page.getByRole("tab", { name: "Focus", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(user.page.getByText("Nothing needs your action", { exact: true })).toBeVisible();
  await expect(updatesTab.getByRole("img", { name: "Unread updates" })).toBeVisible();
  await user.page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = user.page.getByRole("region", { name: "Notification activity" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByLabel("2 new updates", { exact: true })).toBeVisible();
  await expect(
    list.getByText("Please review the final release checklist.", { exact: true }),
  ).toBeVisible();
  await list.getByRole("button", { name: "Show all 2 updates", exact: true }).click();
  const events = list.getByRole("list", { name: "Group events" });
  await expect(events.getByRole("listitem")).toHaveCount(2);
  const unread = () =>
    account.request
      .get("/api/v1/context/notifications/unread", {
        params: { organizationId: account.organizationId },
      })
      .then(async (response) => (await response.json()).data);
  expect(await unread()).toEqual({ unread: true });
  await expect(events.locator(`a[href*="messageId=${latest.id}"]`)).toContainText("Please review");
  await list.getByRole("link", { name: /replied in a thread in .*, unread$/ }).click();
  await expect(
    user.page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByText("Please review the final release checklist.", { exact: true }),
  ).toBeVisible();
  await expect.poll(unread).toEqual({ unread: false });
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
  const updatesTab = page.getByRole("tab", { name: "Updates", exact: true });
  const unreadIndicator = updatesTab.getByRole("img", { name: "Unread updates" });
  await expect(unreadIndicator).toBeVisible();
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  await expect(unreadIndicator).toBeVisible();
  const list = page.getByRole("region", { name: "Notification activity" });
  await list.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await expect(unreadIndicator).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(unreadIndicator).toBeVisible();
  await page.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await expect(unreadIndicator).toHaveCount(0);
  await page.getByRole("button", { name: "Show all updates", exact: true }).click();
  await list.getByRole("button", { name: "Mark as unread", exact: true }).click();
  await expect(list.getByRole("button", { name: "Mark as read", exact: true })).toBeVisible();
  await expect(unreadIndicator).toBeVisible();
  await page.reload();
  await expect(unreadIndicator).toBeVisible();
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
  const list = page.getByRole("region", { name: "Notification activity" });
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await page.getByRole("button", { name: "Show older", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(21);
  // The inbox shows "caught up" from its optimistic update before the server handles the
  // request, so the server state is read only after the read-all response.
  const readAll = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/context/notifications/read-all" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  expect((await readAll).ok(), "The server accepts mark all as read").toBe(true);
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
  await user.page.getByRole("radio", { name: "Mentions", exact: true }).click();
  await expect(user.page.getByRole("heading", { name: "No matching updates" })).toBeVisible();
  await expect(
    user.page.getByRole("button", { name: "Mark all as read", exact: true }),
  ).toBeEnabled();
});

test("an access failure removes cached update previews instead of showing stale private content", async ({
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
  const list = page.getByRole("region", { name: "Notification activity" });
  await expect(list.getByText(body, { exact: true })).toBeVisible();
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
  await list.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Updates unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(list).toHaveCount(0);
});
