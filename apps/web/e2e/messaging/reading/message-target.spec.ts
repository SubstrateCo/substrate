import { conversation, expectChange, post, test, visit } from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect } from "@playwright/test";

test("a reply permalink in a short thread shows every reply without a jump to latest", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Short thread root",
  });
  const first = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Linked reply",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Newer reply",
  });
  const viewer = await client(actors.sender);
  await visit(viewer, channel.id, "/messages", { messageId: first.id });
  const thread = viewer.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread.getByLabel("Linked message", { exact: true })).toContainText("Linked reply");
  await expect(thread.getByText("Newer reply", { exact: true })).toBeVisible();
  const editor = thread.getByRole("textbox", { name: "Reply in thread" });
  await editor.fill("Sent reply");
  await editor.press("Enter");
  await expect(thread.getByText("Sent reply", { exact: true })).toBeVisible();
  await expect(
    viewer.page.getByRole("button", { name: /^(Latest replies|Back to latest)$/ }),
  ).toHaveCount(0);
});

test("root and reply permalinks retain root reactions outside the timeline and refresh local and remote changes", async ({
  historyActors: actors,
  client,
}) => {
  test.setTimeout(45_000);
  const channel = await conversation(actors.sender, [actors.member.email]);
  const react = async (messageId: string) => {
    const response = await actors.member.request.post("/api/v1/messaging/reactions", {
      data: { organizationId: actors.member.organizationId, messageId, emoji: "👍" },
    });
    expect(response.ok()).toBe(true);
  };
  const targets: { target: "root" | "reply"; root: { id: string }; messageId: string }[] = [];
  for (const target of ["root", "reply"] as const) {
    const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: `Reacted ${target} root ${channel.id}`,
    });
    const reply = await post<{ id: string }>(actors.member, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body: `First ${target} reply ${channel.id}`,
    });
    await react(root.id);
    targets.push({ target, root, messageId: target === "root" ? root.id : reply.id });
  }
  // Many pages after the targets, so their windows do not reach the newest messages.
  await postAll(actors.member, { conversationId: channel.id }, numbered("Later message", 0, 100));
  await postAll(actors.sender, { conversationId: channel.id }, numbered("Later message", 100, 200));
  const viewer = await client(actors.sender);
  let live = false;
  await viewer.page.routeWebSocket("**/api/v1/realtime?*", (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (live || JSON.parse(message.toString()).type !== "change") socket.send(message);
    });
  });
  for (const { target, root, messageId } of targets) {
    live = false;
    const search = new URLSearchParams({
      workspaceId: actors.sender.organizationId,
      conversationId: channel.id,
      messageId,
    });
    await viewer.page.goto(`/messages?${search}`);
    const rootBody = `Reacted ${target} root ${channel.id}`;
    const thread = viewer.page.getByRole("complementary", { name: "Thread", exact: true });
    const rootArticle = thread.getByRole("article").filter({ hasText: rootBody });
    const reaction = (count: number) =>
      rootArticle.getByRole("button", {
        name: `👍, ${count} ${count === 1 ? "reaction" : "reactions"}`,
        exact: true,
      });
    await expect(reaction(1)).toHaveAttribute("aria-pressed", "false");
    const latest = viewer.page.getByRole("button", { name: "Back to latest", exact: true });
    await latest.click();
    await expect(latest).toBeHidden();
    await expect(viewer.page.getByText(rootBody, { exact: true })).toHaveCount(1);
    const toggled = viewer.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/messaging/reactions" &&
        response.request().method() === "POST",
    );
    await reaction(1).click();
    expect((await toggled).status()).toBe(200);
    await expect(reaction(2)).toHaveAttribute("aria-pressed", "true");
    await reaction(2).click();
    await expect(reaction(1)).toHaveAttribute("aria-pressed", "false");
    live = true;
    const since = viewer.events.length;
    await react(root.id);
    await expectChange(viewer, since, "messaging", channel.id);
    await expect(reaction(1)).toHaveCount(0);
    await react(root.id);
    await expect(reaction(1)).toHaveAttribute("aria-pressed", "false");
  }
});
