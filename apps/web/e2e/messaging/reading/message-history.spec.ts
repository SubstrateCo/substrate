import { conversation, post, test } from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect } from "@playwright/test";

test("a conversation with exactly one page of messages shows its start after scrolling up", async ({
  historyActors: actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  await postAll(actors.sender, { conversationId: channel.id }, numbered("History message", 0, 50));
  const viewer = await client(actors.sender);
  const search = new URLSearchParams({
    workspaceId: actors.sender.organizationId,
    conversationId: channel.id,
  });
  await viewer.page.goto(`/messages?${search}`);
  const log = viewer.page.getByRole("log", { name: "Messages", exact: true });
  await expect(log.getByRole("article")).toHaveCount(50);
  await log.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(log.getByText("History message 0", { exact: true })).toBeInViewport();
  await expect(log.getByRole("article")).toHaveCount(50);
  await expect(viewer.page.getByText(/No messages yet/)).toHaveCount(0);
});

test("scrolling up loads older pages on its own and keeps the reader's place", async ({
  historyActors: actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(actors.sender, [actors.member.email]);
  await postAll(
    actors.member,
    { conversationId: channel.id },
    numbered("Paged history", 0, 65, "."),
  );
  // The trailing period keeps "message 7." from matching "message 70.".
  await postAll(
    actors.sender,
    { conversationId: channel.id },
    numbered("Paged history", 65, 129, "."),
  );
  const latest = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Paged history 129.",
  });
  // Start at the bottom, not at the first unread message from the second writer.
  const marked = await actors.sender.request.post("/api/v1/messaging/read", {
    data: {
      organizationId: actors.sender.organizationId,
      conversationId: channel.id,
      messageId: latest.id,
    },
  });
  expect(marked.ok()).toBe(true);
  const viewer = await client(actors.sender);
  const search = new URLSearchParams({
    workspaceId: actors.sender.organizationId,
    conversationId: channel.id,
  });
  await viewer.page.goto(`/messages?${search}`);
  const { page } = viewer;
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const articles = log.getByRole("article");
  const start = log.getByText("Paged history 0.", { exact: true });
  await expect(articles.last()).toBeInViewport();
  // A page may already be loading, so read the shown count and message at the moment of the scroll.
  const scrollToTop = () =>
    log.evaluate((node) => {
      node.scrollTop = 0;
      const top = node.getBoundingClientRect().top;
      const shown = [...node.querySelectorAll("article")].filter(
        (row) => !row.closest("[data-history-placeholder]"),
      );
      const reached = shown.find((row) => row.getBoundingClientRect().bottom > top);
      return {
        count: shown.length,
        reached: reached?.textContent.match(/Paged history \d+\./)?.[0],
      };
    });
  for (let scrolls = 0; scrolls < 3 && (await articles.count()) < 130; scrolls++) {
    const { count, reached } = await scrollToTop();
    expect(reached).toBeDefined();
    if (count === 130) break;
    await expect.poll(() => articles.count()).toBeGreaterThan(count);
    // Older pages load above the reader: the message they reached stays in view.
    await expect(articles.filter({ hasText: reached! })).toBeInViewport();
  }
  await log.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(start).toBeInViewport();
  await expect(articles).toHaveCount(130);
  await expect(page.getByRole("button", { name: "Back to latest", exact: true })).toHaveCount(0);
});

test("scrolling up offers a quiet scroll to latest, and only a newer message offers New messages", async ({
  historyActors: actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  await postAll(actors.sender, { conversationId: channel.id }, numbered("Scroll message", 0, 39));
  await postAll(actors.sender, { conversationId: channel.id }, ["Scroll message 39"]);
  const viewer = await client(actors.sender);
  const search = new URLSearchParams({
    workspaceId: actors.sender.organizationId,
    conversationId: channel.id,
  });
  await viewer.page.goto(`/messages?${search}`);
  const { page } = viewer;
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const message = (body: string) => log.getByRole("article").filter({ hasText: body }).last();
  const scrollToLatest = page.getByRole("button", { name: "Jump to latest", exact: true });
  const newMessages = page.getByRole("button", { name: "New messages", exact: true });
  await expect(message("Scroll message 39")).toBeInViewport();
  await expect(scrollToLatest).toHaveCount(0);

  await log.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(scrollToLatest).toBeVisible();
  await expect(newMessages).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to latest", exact: true })).toHaveCount(0);

  await post(actors.member, "messaging/messages", {
    conversationId: channel.id,
    body: "Arrives while away",
  });
  await expect(newMessages).toBeVisible();
  await expect(scrollToLatest).toHaveCount(0);
  await expect(message("Arrives while away")).not.toBeInViewport();

  await newMessages.click();
  await expect(message("Arrives while away")).toBeInViewport();
  await expect(newMessages).toHaveCount(0);
  await expect(scrollToLatest).toHaveCount(0);

  await log.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(scrollToLatest).toBeVisible();
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Sent while away");
  await editor.press("Enter");
  await expect(message("Sent while away")).toBeInViewport();
  await expect(newMessages).toHaveCount(0);
  await expect(scrollToLatest).toHaveCount(0);
});

test("sending from a linked older message returns to the newest messages", async ({
  historyActors: actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(actors.sender, [actors.member.email]);
  const linked = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Linked older message",
  });
  // Many pages after the link, so its window does not reach the newest messages.
  await postAll(actors.member, { conversationId: channel.id }, numbered("Paged message", 0, 100));
  await postAll(actors.sender, { conversationId: channel.id }, numbered("Paged message", 100, 200));
  const viewer = await client(actors.sender);
  const search = new URLSearchParams({
    workspaceId: actors.sender.organizationId,
    conversationId: channel.id,
    messageId: linked.id,
  });
  await viewer.page.goto(`/messages?${search}`);
  const { page } = viewer;
  const backToLatest = page.getByRole("button", { name: "Back to latest", exact: true });
  await expect(backToLatest).toBeVisible();

  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Sent from an older page");
  await editor.press("Enter");
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await expect(
    log.getByRole("article").filter({ hasText: "Sent from an older page" }),
  ).toBeInViewport();
  await expect(backToLatest).toHaveCount(0);
});
