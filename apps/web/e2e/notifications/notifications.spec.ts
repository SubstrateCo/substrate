import {
  acceptCollaboration,
  conversation,
  expectChange,
  post,
  send,
  test,
  visit,
} from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test("mark all stays available when only an unloaded older group is unread", async ({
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
  const response = await account.request.get("/api/v1/context/notifications/groups", {
    params: { organizationId: account.organizationId },
  });
  const groups = (await response.json()).data.items;
  for (const group of groups) {
    const read = await account.request.post("/api/v1/context/notifications/read-group", {
      data: {
        organizationId: account.organizationId,
        groupKey: group.groupKey,
        through: group.newestCursor,
      },
    });
    expect(read.ok()).toBe(true);
  }
  const recipient = await client(account);
  await visit(recipient, undefined, "/notifications");
  const feed = recipient.page.getByRole("region", { name: "Notifications", exact: true });
  await expect(feed.getByRole("button", { name: "Mark as read", exact: true })).toHaveCount(0);
  await expect(feed.getByRole("button", { name: "Show older", exact: true })).toBeVisible();
  await feed.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(feed.getByRole("button", { name: "Mark all as read", exact: true })).toBeDisabled();
  const unread = await account.request.get("/api/v1/context/notifications/unread", {
    params: { organizationId: account.organizationId },
  });
  expect((await unread.json()).data).toEqual({ unread: false });
  await feed.getByRole("button", { name: "Show older", exact: true }).click();
  await expect(feed.getByRole("button", { name: "Mark as read", exact: true })).toHaveCount(0);
});

test("dark notification inbox filters real records and clears everything beyond the selected type", async ({
  actors,
  account: author,
  client,
}) => {
  test.setTimeout(60_000);
  const account = actors.partner;
  await author.request.post("/api/auth/update-user", { data: { name: "Maya Chen" } });
  const channel = await post<{ id: string }>(author, "messaging/conversations", {
    kind: "channel",
    name: "Design review",
    private: false,
    shareHistory: true,
    emails: [account.email],
  });
  await acceptCollaboration(account, channel.id);
  const direct = await post<{ id: string }>(author, "messaging/conversations", {
    kind: "dm",
    emails: [account.email],
    shareHistory: true,
  });
  await acceptCollaboration(account, direct.id);
  await post(author, "messaging/messages", {
    conversationId: direct.id,
    body: "Could you take a look at the launch plan when you have a moment?",
  });
  for (const [title, body] of [
    [
      "Navigation refresh",
      "The updated sidebar is ready. Can you review the spacing and hierarchy?",
    ],
    [
      "Launch checklist",
      "Everything is ready for Thursday. The final checklist is attached to the task.",
    ],
    [
      "Notification inbox",
      "Grouped updates should make it easier to see what needs your attention.",
    ],
    ["Desktop polish", "The dark theme now uses quieter dividers and consistent row spacing."],
  ]) {
    const root = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: channel.id,
      body: title,
    });
    await post(author, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body,
    });
    if (title === "Navigation refresh")
      await post(author, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: "I also checked the compact layout. The timestamps line up nicely.",
      });
  }
  const user = await client(account);
  await user.page.addInitScript(() => localStorage.setItem("substrate-theme", "dark"));
  await visit(user, undefined, "/notifications");
  await expect(user.page.locator("html")).toHaveClass(/dark/);
  const feed = user.page.getByRole("region", { name: "Notifications", exact: true });
  await expect(feed.getByRole("button", { name: "Show 2 events", exact: true })).toBeVisible();
  const summary = feed
    .getByRole("list", { name: "Notification activity" })
    .getByRole("link")
    .first();
  const preview = feed.getByText(
    "The dark theme now uses quieter dividers and consistent row spacing.",
    { exact: true },
  );
  const wideSummary = await summary.boundingBox();
  const widePreview = await preview.boundingBox();
  expect(widePreview!.x).toBeGreaterThan(wideSummary!.x + wideSummary!.width);
  await captureScreenshot(user.page, "notifications-dark-inbox");
  await feed.getByRole("button", { name: "Filter", exact: true }).click();
  await captureScreenshot(user.page, "notifications-dark-filter-picker");
  await user.page.getByRole("option", { name: "Status", exact: true }).click();
  await user.page.getByRole("option", { name: "Unread", exact: true }).click();
  await feed.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Type", exact: true }).click();
  await user.page.getByRole("option", { name: "Mention", exact: true }).click();
  await user.page.keyboard.press("Escape");
  await expect(feed.getByRole("heading", { name: "No matching notifications" })).toBeVisible();
  await captureScreenshot(user.page, "notifications-dark-filtered-empty");
  await expect(feed.getByRole("button", { name: "Mark all as read", exact: true })).toBeEnabled();
  await feed.getByRole("button", { name: "Clear filters", exact: true }).first().click();
  await feed.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Status", exact: true }).click();
  await user.page.getByRole("option", { name: "Unread", exact: true }).click();
  await feed.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Type", exact: true }).click();
  await user.page.getByRole("option", { name: "Reply", exact: true }).click();
  await user.page.keyboard.press("Escape");
  await expect(feed.getByRole("group", { name: "Type is Reply", exact: true })).toBeVisible();
  await feed.getByRole("button", { name: "Show 2 events", exact: true }).click();
  await expect(feed.getByRole("list", { name: "Group events" }).getByRole("link")).toHaveCount(2);
  await captureScreenshot(user.page, "notifications-dark-filtered");
  await user.page.setViewportSize({ width: 820, height: 900 });
  const compactSummary = await summary.boundingBox();
  const compactPreview = await preview.boundingBox();
  expect(compactPreview!.y).toBeGreaterThan(compactSummary!.y);
  await captureScreenshot(user.page, "notifications-dark-compact");
  expect(await user.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await user.page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(user.page, "notifications-dark-narrow");
  expect(await user.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await feed.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(feed.getByRole("button", { name: "Mark all as read", exact: true })).toBeDisabled();
  await expect(feed.getByRole("button", { name: "Mark all as read", exact: true })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const unread = await account.request.get("/api/v1/context/notifications/unread", {
    params: { organizationId: account.organizationId },
  });
  expect((await unread.json()).data).toEqual({ unread: false });
  await user.page.setViewportSize({ width: 1440, height: 900 });
  await feed.getByRole("button", { name: "Clear filters", exact: true }).first().click();
  await expect(feed.getByRole("button", { name: "Mark as read", exact: true })).toHaveCount(0);
  await captureScreenshot(user.page, "notifications-dark-read");
});

test("single and grouped notifications expand to the correct events without marking them read", async ({
  actors,
  account,
  client,
}) => {
  const channel = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "channel",
    name: "Launch planning",
    private: true,
    shareHistory: true,
    emails: [account.email, actors.member.email],
  });
  await acceptCollaboration(account, channel.id);
  const root = (body: string) =>
    post<{ id: string }>(account, "messaging/messages", { conversationId: channel.id, body });
  const reply = (actor: typeof account, threadId: string, body: string) =>
    post<{ id: string }>(actor, "messaging/messages", {
      conversationId: channel.id,
      threadId,
      body,
    });
  const single = await root("Design handoff");
  const singleReply = await reply(
    actors.sender,
    single.id,
    "The updated product screens are ready for your review.",
  );
  const launch = await root("Launch checklist");
  await reply(
    actors.sender,
    launch.id,
    "The release checklist is ready. Can everyone check their section?",
  );
  const newest = await reply(
    actors.member,
    launch.id,
    "We’re all set for Thursday. The final launch checklist is ready to review.",
  );
  const recipient = await client(account);
  await recipient.page.emulateMedia({ reducedMotion: "reduce" });
  await visit(recipient, undefined, "/notifications");
  const list = recipient.page.getByRole("list", { name: "Notification activity", exact: true });
  await expect(
    list.getByRole("link", {
      name: `${actors.member.name} and 1 other replied to a thread in Launch planning, unread`,
    }),
  ).toBeVisible();
  await expect(list.locator(`a[href*="messageId=${singleReply.id}"]`)).toBeVisible();
  const singleRow = list
    .getByRole("listitem")
    .filter({ has: recipient.page.locator(`a[href*="messageId=${singleReply.id}"]`) });
  const badge = singleRow.locator("[data-slot=item-media] > span").last();
  const badgeAppearance = () =>
    badge.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, ring: style.boxShadow };
    });
  await recipient.page.mouse.move(0, 0);
  const appearance = await badgeAppearance();
  const row = singleRow.locator("[data-slot=item]");
  const rowBackground = await row.evaluate((element) => getComputedStyle(element).backgroundColor);
  await singleRow.hover();
  await expect(row).not.toHaveCSS("background-color", rowBackground);
  expect(await badgeAppearance()).toEqual(appearance);
  await list.getByRole("button", { name: "Show 2 events", exact: true }).click();
  const events = list.getByRole("list", { name: "Group events" });
  await expect(events.getByRole("link")).toHaveCount(2);
  await expect(events.locator(`a[href*="messageId=${newest.id}"]`)).toBeVisible();
  await list.getByRole("button", { name: "Hide 2 events", exact: true }).click();
  await expect(events).toHaveCount(0);
  await list.getByRole("button", { name: "Show 2 events", exact: true }).click();
  await expect(events.getByRole("link")).toHaveCount(2);
  await expect(list.getByText("2 unread", { exact: true })).toBeVisible();
});

test("notifications page complete groups, filter unread, and mark groups and all items as read", async ({
  actors,
  client,
  account,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Paginated notifications",
  });
  const reply = (threadId: string, body: string) =>
    post(actors.sender, "messaging/messages", { conversationId: channel.id, threadId, body });
  const threads = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      post<{ id: string }>(account, "messaging/messages", {
        conversationId: channel.id,
        body: `Thread ${index + 1}`,
      }),
    ),
  );
  await Promise.all([
    reply(root.id, "Page reply 0"),
    ...threads.map((thread, index) => reply(thread.id, `Page reply ${index + 1}`)),
  ]);
  await reply(root.id, "Newest grouped reply");
  const recipient = await client(account);
  await visit(recipient, undefined, "/tasks");
  await expect(recipient.page.getByText("Loading workspace details")).toHaveCount(0);
  await recipient.page
    .getByRole("navigation", { name: "Apps" })
    .getByRole("link", { name: /^Notifications/ })
    .click();
  const feed = recipient.page.getByRole("region", { name: "Notifications", exact: true });
  const rows = feed.getByRole("list", { name: "Notification activity" }).getByRole("listitem");
  await expect(rows).toHaveCount(20);
  await expect(rows.first().getByRole("link")).toHaveAccessibleName(
    `${actors.sender.name} replied to a thread in ${channel.name}, unread`,
  );
  await expect(rows.first()).toContainText("Newest grouped reply");
  await expect(rows.first()).toContainText("2 events");
  await feed.getByRole("button", { name: "Show older", exact: true }).click();
  await expect(rows).toHaveCount(21);
  await expect(feed.getByRole("button", { name: "Show older", exact: true })).toHaveCount(0);
  await feed.getByRole("button", { name: "Filter", exact: true }).click();
  await recipient.page.getByRole("option", { name: "Status", exact: true }).click();
  await recipient.page.getByRole("option", { name: "Unread", exact: true }).click();
  await expect(feed.getByRole("group", { name: "Status is Unread", exact: true })).toBeVisible();
  await expect(rows).toHaveCount(20);
  const readHref = await rows.first().getByRole("link").getAttribute("href");
  await rows.first().getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(rows.locator(`a[href="${readHref}"]`)).toHaveCount(0);
  await feed.getByRole("button", { name: "Mark all as read", exact: true }).click();
  await expect(feed.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  let refreshing = false;
  const groups = (url: URL) =>
    url.pathname === "/api/v1/context/notifications/groups" &&
    url.searchParams.get("filter") === "all";
  await recipient.page.route(
    groups,
    async (route) => {
      refreshing = true;
      await release.promise;
      try {
        await route.continue();
      } finally {
        delivered.resolve();
      }
    },
    { times: 1 },
  );
  try {
    await feed.getByRole("button", { name: "Show all", exact: true }).click();
    await expect.poll(() => refreshing).toBe(true);
    await expect(feed.getByRole("button", { name: "Show older", exact: true })).toBeDisabled();
  } finally {
    release.resolve();
    await delivered.promise;
    await recipient.page.unroute(groups);
  }
  await expect(feed.getByRole("group", { name: "Status is Unread", exact: true })).toHaveCount(0);
  await expect(rows).toHaveCount(20);
  await feed.getByRole("button", { name: "Show older", exact: true }).click();
  await expect(rows).toHaveCount(21);
  await expect(rows.getByRole("button", { name: "Mark as read", exact: true })).toHaveCount(0);
});

test("thread replies deliver live notifications to another organization", async ({
  actors,
  client,
}) => {
  const author = actors.partner;
  const channel = await conversation(actors.sender, [author.email], [author]);
  await post(author, "messaging/messages", {
    conversationId: channel.id,
    body: `Notification root ${channel.id}`,
  });
  const [sender, recipient] = await Promise.all([client(actors.sender), client(author)]);
  await Promise.all([visit(sender, channel.id), visit(recipient, undefined, "/notifications")]);
  const since = recipient.events.length;
  const reply = `Notification reply ${channel.id}`;
  await sender.page.getByRole("button", { name: "Reply in thread", exact: true }).click();
  const [response] = await Promise.all([
    sender.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/messaging/messages" &&
        response.request().method() === "POST",
    ),
    send(sender.page, reply, "Reply in thread"),
  ]);
  expect(response.ok()).toBe(true);
  const { data: sent } = await response.json();
  const notice = recipient.page
    .getByRole("listitem")
    .filter({ has: recipient.page.locator(`a[href*="messageId=${sent.id}"]`) });
  const link = notice.getByRole("link");
  await expect(link).toHaveAccessibleName(
    `${actors.sender.name} replied to a thread in ${channel.name}, unread`,
  );
  await expect(notice).toContainText(reply);
  await expectChange(recipient, since, "notifications");
  await expect(
    recipient.page.getByRole("link", {
      name: "Notifications, unread notifications",
      exact: true,
    }),
  ).toBeVisible();
  await notice.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(link).toHaveAccessibleName(
    `${actors.sender.name} replied to a thread in ${channel.name}`,
  );
  await expect(notice.getByRole("button", { name: "Mark as read", exact: true })).toHaveCount(0);
  await link.click();
  const thread = recipient.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread.getByText(reply, { exact: true })).toBeVisible();
  expect(new URL(recipient.page.url()).searchParams.get("workspaceId")).toBe(author.organizationId);
  expect(new URL(recipient.page.url()).searchParams.get("conversationId")).toBe(channel.id);
  expect(new URL(recipient.page.url()).searchParams.get("messageId")).toBe(sent.id);
  await recipient.page
    .getByRole("navigation", { name: "Apps" })
    .getByRole("link", { name: /^Notifications/ })
    .click();
  await expect(link).toHaveAccessibleName(
    `${actors.sender.name} replied to a thread in ${channel.name}`,
  );
});
