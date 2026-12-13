import {
  conversation,
  conversationButton,
  inviteMember,
  isolateContext,
  post,
  test,
  visit,
  type Actor,
} from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect } from "@playwright/test";

async function joinReader(sender: Actor, reader: Actor): Promise<Actor> {
  const invitation = await inviteMember(sender, reader.email);
  const accepted = await reader.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok()).toBe(true);
  const activated = await reader.request.post("/api/auth/organization/set-active", {
    data: { organizationId: sender.organizationId },
  });
  expect(activated.ok()).toBe(true);
  return {
    ...reader,
    organizationId: sender.organizationId,
    organizationName: sender.organizationName,
    state: await reader.request.storageState(),
  };
}

async function unreadHistory(sender: Actor, member: Actor, previous = 25) {
  const channel = await conversation(sender, [member.email]);
  const say = (body: string) =>
    post<{ id: string }>(sender, "messaging/messages", { conversationId: channel.id, body });
  const linked = await say("Explicit older destination");
  await postAll(member, { conversationId: channel.id }, numbered("Already read", 0, previous, "."));
  const read = await say("Last read message");
  const marked = await member.request.post("/api/v1/messaging/read", {
    data: {
      organizationId: member.organizationId,
      conversationId: channel.id,
      messageId: read.id,
    },
  });
  expect(marked.ok()).toBe(true);
  const first = await say("First unread outside the newest page");
  await postAll(sender, { conversationId: channel.id }, numbered("Unread update", 0, 85, "."));
  const newest = await say("Newest unread message");
  return { channel, linked, first, newest };
}

async function unreadRow(member: Actor, conversationId: string) {
  const response = await member.request.get("/api/v1/messaging/unread", {
    params: { organizationId: member.organizationId, conversationId },
  });
  expect(response.ok()).toBe(true);
  const result: {
    data: { conversationId: string; firstUnreadMessageId: string | null; unreadCount: number }[];
  } = await response.json();
  return result.data.find((row) => row.conversationId === conversationId);
}

test("opening more than 50 unread messages does not lose the first unread position or clear it while history loads", async ({
  historyActors: actors,
  client,
}) => {
  test.setTimeout(60_000);
  const { sender, member } = actors;
  const { channel, first, newest } = await unreadHistory(sender, member, 0);
  const reader = await client(member);
  const { page } = reader;
  const release = Promise.withResolvers<void>();
  let loadingUnread = false;
  const reads: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/v1/messaging/read")
      return;
    const data = request.postDataJSON();
    if (data.conversationId === channel.id) reads.push(data);
  });
  await page.route("**/api/v1/messaging/messages?*", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("aroundMessageId") !== first.id) return route.continue();
    const response = await route.fetch();
    loadingUnread = true;
    await release.promise;
    await route.fulfill({ response });
  });
  const latestResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/v1/messaging/messages" &&
      url.searchParams.get("conversationId") === channel.id &&
      !url.searchParams.has("aroundMessageId")
    );
  });
  try {
    // `visit` waits for every realtime refresh; this test deliberately holds one history read.
    await page.goto(
      `/messages?${new URLSearchParams({
        workspaceId: member.organizationId,
        conversationId: channel.id,
      })}`,
    );
    const latest: { data: { id: string }[] } = await (await latestResponse).json();
    expect(latest.data.some((message) => message.id === newest.id)).toBe(true);
    expect(latest.data.some((message) => message.id === first.id)).toBe(false);
    await expect.poll(() => loadingUnread).toBe(true);
    // The newest page can finish first. It must not start a viewing lease or move the cursor.
    expect(reads).toEqual([]);
    expect(await unreadRow(member, channel.id)).toMatchObject({
      firstUnreadMessageId: first.id,
      unreadCount: 87,
    });
    release.resolve();

    const log = page.getByRole("log", { name: "Messages", exact: true });
    const divider = log.getByRole("separator", { name: "New messages", exact: true });
    const firstMessage = log.getByRole("article").filter({
      has: page.getByText("First unread outside the newest page", { exact: true }),
    });
    await expect(divider).toBeInViewport();
    await expect(firstMessage).toBeInViewport();
    expect((await divider.boundingBox())!.y).toBeLessThan((await firstMessage.boundingBox())!.y);
    await expect(log.getByText("Newest unread message", { exact: true })).not.toBeInViewport();
    expect(reads).toEqual([]);
    expect(await unreadRow(member, channel.id)).toMatchObject({
      firstUnreadMessageId: first.id,
      unreadCount: 87,
    });

    await page.getByRole("button", { name: /^(Back to latest|Jump to latest)$/ }).click();
    await expect(log.getByText("Newest unread message", { exact: true })).toBeInViewport();
    await expect.poll(() => unreadRow(member, channel.id)).toBeUndefined();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("an explicit older message link is not replaced by an unread history opening", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const member = actors.sender;
  const { channel, linked, first } = await unreadHistory(actors.member, member);
  const reader = await client(member);
  const around: string[] = [];
  reader.page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname !== "/api/v1/messaging/messages") return;
    const id = url.searchParams.get("aroundMessageId");
    if (id) around.push(id);
  });
  await visit(reader, channel.id, "/messages", { messageId: linked.id, messageView: "auto" });
  const log = reader.page.getByRole("log", { name: "Messages", exact: true });
  await expect(log.getByText("Explicit older destination", { exact: true })).toBeInViewport();
  await expect(
    log.getByText("First unread outside the newest page", { exact: true }),
  ).not.toBeInViewport();
  expect(around).toContain(linked.id);
  expect(around).not.toContain(first.id);
  expect(await unreadRow(member, channel.id)).toMatchObject({
    firstUnreadMessageId: first.id,
  });
});

test("the latest opening preference is not replaced by an unread history opening", async ({
  actors,
  partnerAccount,
  client,
}) => {
  test.setTimeout(60_000);
  const member = await joinReader(partnerAccount, actors.member);
  const { channel, first } = await unreadHistory(partnerAccount, member, 0);
  const reader = await client(member);
  const { page } = reader;
  isolateContext(page);
  await page.addInitScript(() =>
    localStorage.setItem("substrate:messaging:conversation-opening", JSON.stringify("latest")),
  );
  const around: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname !== "/api/v1/messaging/messages") return;
    const id = url.searchParams.get("aroundMessageId");
    if (id) around.push(id);
  });
  await visit(reader, channel.id);
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await expect(log.getByText("Newest unread message", { exact: true })).toBeInViewport();
  await expect(conversationButton(page, channel.name).getByLabel(/unread/)).toHaveCount(0);
  await expect.poll(() => unreadRow(member, channel.id)).toBeUndefined();
  expect(around).not.toContain(first.id);
});
