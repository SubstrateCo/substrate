import { callTool, claimTurn, createAgent } from "../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

const settings = (page: Page) => page.getByRole("region", { name: "Agent settings", exact: true });

const openSettings = (page: Page) =>
  page.getByRole("tab", { name: "Settings", exact: true }).click();

/** Settings fill the agent's pane until the owner goes back to its messages. */
const closeSettings = (page: Page) =>
  page.getByRole("tab", { name: "Messages", exact: true }).click();

test("selecting an agent opens its existing messages and settings keep the conversation intact", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    private: true,
    agentIds: [agent.id],
  });
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Prepare the launch review",
  });
  const turn = await claimTurn(account, agent, {
    id: root.id,
    conversationId: dm.id,
    threadId: null,
  });
  await callTool(account, turn, "reply", {
    body: "The launch summary is ready",
    to: { conversationId: dm.id, threadId: root.id },
  });
  const user = await client(account);
  await visit(user, undefined, "/agents");
  await user.page.getByRole("link", { name: agent.name }).click();
  await expect(user.page.getByRole("tab", { name: "Messages", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const header = user.page
    .getByRole("region", { name: "Agent", exact: true })
    .locator("header")
    .first();
  await expect(header.getByText("Working", { exact: true })).toBeVisible();
  await expect(
    user.page.getByRole("article").filter({ hasText: "Prepare the launch review" }),
  ).toBeVisible();
  const editor = user.page.getByRole("textbox", {
    name: `Start a new topic with ${agent.name}`,
    exact: true,
  });
  await editor.fill("Review the checklist next");
  await openSettings(user.page);
  await expect(user.page.getByLabel("Agent name", { exact: true })).toHaveValue(agent.name);
  await closeSettings(user.page);
  await expect(settings(user.page)).toHaveCount(0);
  await expect(editor).toHaveText("Review the checklist next");
  await editor.press("Enter");
  await expect(
    user.page.getByRole("article").filter({ hasText: "Review the checklist next" }),
  ).toBeVisible();
  const original = user.page.getByRole("article").filter({ hasText: "Prepare the launch review" });
  await original.hover();
  await original.getByRole("button", { name: "Reply in thread", exact: true }).click();
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread).toBeVisible();
  const reply = thread.getByRole("article").filter({ hasText: "The launch summary is ready" });
  await expect(reply.getByText(agent.name, { exact: true })).toBeVisible();
  expect(new URL(user.page.url()).pathname).toBe("/agents");
  expect(new URL(user.page.url()).searchParams.get("messageId")).toBe(root.id);
  await user.page.reload();
  await expect(thread).toBeVisible();
  await visit(user, dm.id);
  await expect(
    user.page.getByRole("button", { name: "Add people and agents", exact: true }),
  ).toHaveCount(0);
  await expect(
    user.page.getByRole("article").filter({ hasText: "Review the checklist next" }),
  ).toBeVisible();
});

test("an agent without a DM waits for Start conversation, and a disabled agent asks to be enabled first", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const name = `Disabled helper ${crypto.randomUUID()}`;
  const saved = await account.request.post("/api/v1/agents/actors/save", {
    data: { name, instructions: "", harness: "opencode", enabled: false },
  });
  expect(saved.ok()).toBe(true);
  const { data: disabled } = z
    .object({ data: z.object({ id: z.uuid() }) })
    .parse(await saved.json());
  let user = await client(account);

  await test.step("an agent without a DM waits for Start conversation and then reuses it", async () => {
    await visit(user, undefined, "/agents", { agentId: agent.id });
    const list = async () => {
      const response = await account.request.get("/api/v1/messaging/conversations", {
        params: { organizationId: account.organizationId },
      });
      expect(response.ok()).toBe(true);
      const { data } = z
        .object({
          data: z.array(z.object({ id: z.uuid(), kind: z.string() })),
        })
        .parse(await response.json());
      return data.filter((item) => item.kind === "agent_dm");
    };
    const start = user.page.getByRole("button", { name: "Start conversation", exact: true });
    await expect(start).toBeVisible();
    expect(await list()).toHaveLength(0);
    await openSettings(user.page);
    await expect(user.page.getByLabel("Agent name", { exact: true })).toHaveValue(agent.name);
    await closeSettings(user.page);
    await expect(start).toBeVisible();
    await user.page.reload();
    await expect(start).toBeVisible();
    expect(await list()).toHaveLength(0);
    await start.click();
    const editor = user.page.getByRole("textbox", {
      name: `Start a new topic with ${agent.name}`,
      exact: true,
    });
    await expect(editor).toBeVisible();
    await expect(user.page.getByRole("article")).toHaveCount(0);
    const created = await list();
    expect(created).toHaveLength(1);
    await user.page.reload();
    await expect(editor).toBeVisible();
    expect(await list()).toEqual(created);
  });

  await test.step("a disabled agent directs the owner to enable it before starting a conversation", async () => {
    user = await client(account);
    await visit(user, undefined, "/agents", { agentId: disabled.id });
    await expect(
      user.page.getByRole("heading", { name: "Agent is disabled", exact: true }),
    ).toBeVisible();
    await expect(
      user.page.getByRole("button", { name: "Start conversation", exact: true }),
    ).toHaveCount(0);
    await user.page.getByRole("button", { name: "Open settings", exact: true }).click();
    const enabled = user.page.getByRole("switch", { name: "Enabled", exact: true });
    await expect(enabled).not.toBeChecked();
    await Promise.all([
      user.page.waitForResponse(
        (response) => response.url().endsWith("/actors/update") && response.ok(),
      ),
      enabled.click(),
    ]);
    await expect(enabled).toBeChecked();
    await closeSettings(user.page);
    await user.page.getByRole("button", { name: "Start conversation", exact: true }).click();
    await expect(
      user.page.getByRole("textbox", { name: `Start a new topic with ${name}`, exact: true }),
    ).toBeVisible();
    await user.page.reload();
    await expect(
      user.page.getByRole("textbox", { name: `Start a new topic with ${name}`, exact: true }),
    ).toBeVisible();
  });
});

test("a member adds and removes their own agent through people and members", async ({
  actors,
  client,
}) => {
  const user = await client(actors.member);
  const agent = await createAgent(user.actor);
  const channel = await conversation(actors.sender, [actors.member.email]);
  await visit(user, channel.id);
  await user.page.getByRole("button", { name: /^Members, / }).click();
  await user.page.getByRole("button", { name: "Invite people and agents", exact: true }).click();
  const dialog = user.page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
  await picker.fill(actors.sender.name);
  await expect(dialog.getByRole("option").filter({ hasText: actors.sender.name })).toHaveCount(0);
  await expect(picker).toHaveAttribute("placeholder", "Search your agents");
  await picker.fill(agent.name);
  await dialog.getByRole("option").filter({ hasText: agent.name }).click();
  await dialog.getByRole("button", { name: "Add 1 agent", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await user.page.getByRole("button", { name: "Members, 3 members", exact: true }).click();
  const row = user.page.getByRole("listitem").filter({ hasText: agent.name });
  await expect(row.getByText(agent.name, { exact: true })).toBeVisible();
  await row.getByRole("button", { name: `Remove ${agent.name}`, exact: true }).click();
  await user.page
    .getByRole("dialog", { name: `Remove ${agent.name}?`, exact: true })
    .getByRole("button", { name: "Remove member", exact: true })
    .click();
  await expect(
    user.page.getByRole("button", { name: "Members, 2 members", exact: true }),
  ).toBeVisible();
});
