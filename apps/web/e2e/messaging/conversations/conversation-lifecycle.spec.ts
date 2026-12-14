import { createAgent } from "../../test-support/agents/agent-work";
import { conversation, expectChange, post, test, visit } from "../../test-support/fixtures";
import { project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test("an owner can delete a direct conversation for both participants, and an agent DM from its actions menu", async ({
  actors,
  client,
}) => {
  const body = `DM history ${crypto.randomUUID()}`;
  const [dm, { agent, agentDm }] = await Promise.all([
    post<{ id: string }>(actors.sender, "messaging/conversations", {
      kind: "dm",
      emails: [actors.member.email],
    }).then(async (dm) => {
      await post(actors.sender, "messaging/messages", { conversationId: dm.id, body });
      return dm;
    }),
    createAgent(actors.sender).then(async (agent) => ({
      agent,
      agentDm: await post<{ id: string }>(actors.sender, "messaging/conversations", {
        kind: "agent_dm",
        agentIds: [agent.id],
      }),
    })),
  ]);
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);

  await test.step("an owner can delete a direct conversation for both participants", async () => {
    await Promise.all([visit(sender, dm.id), visit(member, dm.id)]);
    await expect(sender.page.getByRole("article").filter({ hasText: body })).toBeVisible();
    await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await sender.page.getByRole("menuitem", { name: "Delete conversation", exact: true }).click();
    const dialog = sender.page.getByRole("dialog", { name: `Delete ${actors.member.name}?` });
    await expect(dialog.getByText(/This deletes every message/)).toBeVisible();
    await dialog.getByRole("button", { name: "Delete conversation", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => new URL(sender.page.url()).searchParams.get("conversationId"))
      .not.toBe(dm.id);
    await expect(
      member.page.getByRole("heading", {
        name: "Conversation unavailable",
        exact: true,
        level: 2,
      }),
    ).toBeVisible();
    await expect(member.page.getByRole("article").filter({ hasText: body })).toHaveCount(0);
  });

  await test.step("an owner can delete an agent DM from its actions menu", async () => {
    await visit(sender, agentDm.id);
    await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await sender.page.getByRole("menuitem", { name: "Delete conversation", exact: true }).click();
    const dialog = sender.page.getByRole("dialog", { name: `Delete ${agent.name}?` });
    await dialog.getByRole("button", { name: "Delete conversation", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => new URL(sender.page.url()).searchParams.get("conversationId"))
      .not.toBe(agentDm.id);
    await expect(sender.page.getByRole("link", { name: agent.name, exact: true })).toHaveCount(0);
  });
});

test("deleting a channel warns about linked work and removes the channel for every member", async ({
  actors,
  client,
}) => {
  const [created, channel] = await Promise.all([
    project(actors.sender),
    conversation(actors.sender, [actors.member.email]),
  ]);
  const body = `Delete me ${channel.id}`;
  const message = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body,
  });
  const title = `Survives ${channel.id}`;
  await post(actors.sender, "context/source-tasks", {
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    messageId: message.id,
    requestId: crypto.randomUUID(),
    title,
  });
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await Promise.all([visit(sender, channel.id), visit(member, channel.id)]);
  await expect(sender.page.getByRole("article").filter({ hasText: body })).toBeVisible();

  const since = member.events.length;
  await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await sender.page.getByRole("menuitem", { name: "Delete channel", exact: true }).click();
  const dialog = sender.page.getByRole("dialog", { name: `Delete ${channel.name}?` });
  await expect(dialog.getByText(/1 task or project links to its messages/)).toBeVisible();
  await dialog.getByRole("button", { name: "Delete channel", exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => new URL(sender.page.url()).searchParams.get("conversationId"))
    .not.toBe(channel.id);
  await expect(sender.page.getByText(channel.name, { exact: true })).toHaveCount(0);
  await expectChange(member, since, "messaging");
  await expect(
    member.page.getByRole("heading", { name: "Conversation unavailable", exact: true, level: 2 }),
  ).toBeVisible();
  await expect(member.page.getByText(channel.name, { exact: true })).toHaveCount(0);
});

test("members browse public channels in search and join from the list or the channel, and an added viewer loses the join notice", async ({
  actors,
  client,
}) => {
  const create = (name: string) =>
    post<{ id: string; name: string }>(actors.sender, "messaging/conversations", {
      kind: "channel",
      name,
      private: false,
    });
  const [listed, opened, viewed] = await Promise.all([
    create(`browse-${crypto.randomUUID()}`),
    create(`browse-${crypto.randomUUID()}`),
    create(`membership-${crypto.randomUUID()}`),
  ]);
  const member = await client(actors.member);
  const { page } = member;
  const notice = page.getByText(
    "You’re not in this channel. Join it, or post a message, to add it to your sidebar.",
  );

  await test.step("adding a person who is viewing a public channel removes the join notice without a reload", async () => {
    await visit(member, viewed.id);
    await expect(notice).toBeVisible();
    const added = await actors.sender.request.post("/api/v1/messaging/members", {
      data: {
        organizationId: actors.sender.organizationId,
        conversationId: viewed.id,
        emails: [actors.member.email],
      },
    });
    expect(added.ok()).toBe(true);
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("link", { name: viewed.name, exact: true })).toBeVisible();
  });

  // Browsing starts from a fresh Messages page, as it did on its own.
  await visit(member);
  await expect(page.getByText(listed.name, { exact: true })).toHaveCount(0);

  const search = page.getByRole("region", { name: "Workspace search", exact: true });
  const channels = search.getByRole("tab", { name: "Channels", exact: true });
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  async function browseChannels() {
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await channels.click();
  }

  await browseChannels();
  await expect(channels).toHaveAttribute("aria-selected", "true");
  await expect(search.getByText("Browse channels", { exact: true })).toBeVisible();
  await input.fill(listed.name);
  const result = search.getByRole("option").filter({ hasText: listed.name });
  await expect(result.getByText("1 member", { exact: true })).toBeVisible();
  await result.getByRole("button", { name: `Join ${listed.name}`, exact: true }).click();
  await expect(result.getByText("Joined", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: listed.name, exact: true })).toBeVisible();

  await browseChannels();
  await input.fill(opened.name);
  await search.getByRole("link", { name: `Channel: ${opened.name}`, exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("conversationId")).toBe(opened.id);
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Join channel", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("link", { name: opened.name, exact: true })).toBeVisible();
});
test("a member leaves a private channel and loses access to it", async ({ actors, client }) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const member = await client(actors.member);
  await visit(member, channel.id);
  await member.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await expect(member.page.getByRole("menuitem", { name: /^Delete/ })).toHaveCount(0);
  await member.page.getByRole("menuitem", { name: "Leave channel", exact: true }).click();
  await member.page
    .getByRole("dialog", { name: `Leave ${channel.name}?` })
    .getByRole("button", { name: "Leave channel", exact: true })
    .click();
  await expect
    .poll(() => new URL(member.page.url()).searchParams.get("conversationId"))
    .not.toBe(channel.id);
  await expect(member.page.getByText(channel.name, { exact: true })).toHaveCount(0);
  await visit(member, channel.id);
  await expect(
    member.page.getByRole("heading", { name: "Conversation unavailable", exact: true, level: 2 }),
  ).toBeVisible();
});
