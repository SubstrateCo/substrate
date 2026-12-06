import {
  conversation,
  conversationButton,
  inviteMember,
  post,
  test,
  visit,
  type Actor,
} from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect, type Locator } from "@playwright/test";

const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN;

test("ordinary DMs alert outside messaging and opening them persists the read position", async ({
  account,
  actors,
  client,
}) => {
  const invitation = await inviteMember(actors.sender, account.email);
  const joined = await account.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(joined.ok(), await joined.text()).toBe(true);
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: actors.sender.organizationId },
  });
  expect(activated.ok(), await activated.text()).toBe(true);
  const teammate: Actor = {
    ...account,
    organizationId: actors.sender.organizationId,
    organizationName: actors.sender.organizationName,
    state: await account.request.storageState(),
  };
  await post(teammate, "messaging/conversations", {
    kind: "channel",
    name: `general-${crypto.randomUUID()}`,
  });
  const dm = await post<{ id: string }>(teammate, "messaging/conversations", {
    kind: "dm",
    emails: [actors.sender.email],
  });
  const recipient = await client(teammate);
  const { page } = recipient;
  await visit(recipient, undefined, "/tasks");
  const body = `An ordinary direct message ${dm.id}`;
  await post(actors.sender, "messaging/messages", { conversationId: dm.id, body });
  const apps = page.getByRole("navigation", { name: "Apps", exact: true });
  await expect(
    apps.getByRole("link", { name: "Messages, unread messages", exact: true }),
  ).toBeVisible();
  await apps.getByRole("link", { name: /^Inbox/ }).click();
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  const update = page
    .getByRole("region", { name: "Notification activity", exact: true })
    .getByRole("listitem")
    .filter({ has: page.getByText(body, { exact: true }) });
  await expect(
    update.getByRole("link", {
      name: `${actors.sender.name} sent you a message, unread`,
      exact: true,
    }),
  ).toBeVisible();
  await apps.getByRole("link", { name: "Messages, unread messages", exact: true }).click();
  const row = conversationButton(page, actors.sender.name);
  await expect(row.getByLabel("1 unread message", { exact: true })).toBeVisible();
  await row.click();
  await expect(page.getByRole("article").filter({ hasText: body })).toBeVisible();
  await expect(row.getByLabel("1 unread message", { exact: true })).toHaveCount(0);
  await expect(apps.getByRole("link", { name: "Messages", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("article").filter({ hasText: body })).toBeVisible();
  await expect(row.getByLabel("1 unread message", { exact: true })).toHaveCount(0);
});

test("the timeline marks the thread with unread replies until it is opened", async ({
  actors,
  client,
}) => {
  const { sender, member } = actors;
  const channel = await conversation(sender, [member.email]);
  const say = (body: string, threadId?: string, author = sender) =>
    post<{ id: string }>(author, "messaging/messages", {
      conversationId: channel.id,
      body,
      threadId,
    });
  const quiet = await say("Quiet root", undefined, member);
  const busy = await say("Busy root", undefined, member);
  const read = await say("Already read reply", quiet.id);
  const marked = await member.request.post("/api/v1/messaging/read", {
    data: { organizationId: member.organizationId, conversationId: channel.id, messageId: read.id },
  });
  expect(marked.ok()).toBe(true);
  await say("Unread reply", busy.id);
  await say("Later update");

  const reader = await client(member);
  const { page } = reader;
  await visit(reader, channel.id);
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const root = (body: string) => log.getByRole("article").filter({ hasText: body });
  const unreadThread = root("Busy root").getByRole("button", {
    name: "1 reply, 1 new",
    exact: true,
  });
  await expect(unreadThread).toBeVisible();
  await expect(
    root("Quiet root").getByRole("button", { name: "1 reply", exact: true }),
  ).toBeVisible();
  const row = conversationButton(page, channel.name);
  await expect(row.getByLabel("1 unread message", { exact: true })).toBeVisible();

  await unreadThread.click();
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByText("Unread reply", { exact: true }),
  ).toBeVisible();
  await expect(row.getByLabel(/unread/)).toHaveCount(0);
  await page.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(
    root("Busy root").getByRole("button", { name: "1 reply", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    root("Busy root").getByRole("button", { name: "1 reply", exact: true }),
  ).toBeVisible();
});

test("a conversation opens at a stable New divider and mentions show a badge until the newest message is seen", async ({
  actors,
  client,
}) => {
  const { sender, member } = actors;
  const channel = await conversation(sender, [member.email]);
  const quiet = await conversation(sender, [member.email]);
  const listed = await sender.request.get("/api/v1/messaging/conversations/members", {
    params: { organizationId: sender.organizationId, conversationId: channel.id },
  });
  const memberActorId: string = (await listed.json()).data.find(
    (item: { name: string }) => item.name === member.name,
  ).actorId;
  const say = (actor: typeof sender, body: string) =>
    post<{ id: string }>(actor, "messaging/messages", { conversationId: channel.id, body });
  const target = { conversationId: channel.id };
  await postAll(sender, target, numbered("Earlier", 1, 10));
  const read = (await say(sender, "Earlier 10")).id;
  const marked = await member.request.post("/api/v1/messaging/read", {
    data: { organizationId: member.organizationId, conversationId: channel.id, messageId: read },
  });
  expect(marked.ok()).toBe(true);
  await say(member, "My own note");
  await say(sender, "First new message");
  await say(sender, `@[person:${memberActorId}] please review`);
  await postAll(sender, target, numbered("New", 1, 30));
  await say(sender, "New 30");

  const reader = await client(member);
  const { page } = reader;
  await visit(reader, quiet.id);
  const row = conversationButton(page, channel.name);
  await expect(row.getByLabel("1 mention, 32 unread messages", { exact: true })).toBeVisible();
  await expect(row.getByText("@1", { exact: true })).toBeVisible();

  await row.click();
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const divider = log.getByRole("separator", { name: "New messages", exact: true });
  const message = (body: string) => log.getByRole("article").filter({ hasText: body }).last();
  const first = message("First new message");
  await expect(divider).toBeInViewport();
  await expect(first).toBeInViewport();
  expect(await top(message("My own note"))).toBeLessThan(await top(divider));
  expect(await top(divider)).toBeLessThan(await top(first));
  await expect(message("New 30")).not.toBeInViewport();
  // The newest message is not seen yet, so the count stays. The clicked row is hovered and
  // focused, where desktop swaps the badge for the row menu: it is present, not visible.
  await expect(row.getByLabel("1 mention, 32 unread messages", { exact: true })).toBeAttached();

  await log.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect(message("New 30")).toBeInViewport();
  await expect(row.getByLabel(/unread|mention/)).toHaveCount(0);
  await say(sender, "Arrives while open");
  await expect(message("Arrives while open")).toBeInViewport();
  await expect(divider).toHaveCount(1);
  expect(await top(divider)).toBeLessThan(await top(first));
  expect(await top(message("My own note"))).toBeLessThan(await top(divider));
  await expect(row.getByLabel(/unread|mention/)).toHaveCount(0);

  await page.reload();
  await expect(message("Arrives while open")).toBeInViewport();
  await expect(divider).toHaveCount(0);
});
