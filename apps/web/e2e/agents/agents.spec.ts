import {
  callTool,
  claimTurn,
  createAgent as createHomedAgent,
} from "../test-support/agents/agent-work";
import { conversation, post, test, visit, type Client } from "../test-support/fixtures";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

const settings = (page: Page) => page.getByRole("region", { name: "Agent settings", exact: true });

const openSettings = (page: Page) =>
  page.getByRole("radio", { name: "Settings", exact: true }).click();

/** Settings fill the agent's pane until the owner goes back to its messages. */
const closeSettings = (page: Page) =>
  page.getByRole("radio", { name: "Messages", exact: true }).click();

const settingsPage = (page: Page, name: string) =>
  settings(page).getByRole("link", { name, exact: true }).click();

const instructions = (page: Page) =>
  page.getByRole("textbox", { name: "Additional instructions (optional)", exact: true });

async function createAgent(user: Client, name: string) {
  await visit(user, undefined, "/agents");
  await user.page.getByLabel("New agent", { exact: true }).first().click();
  await user.page.getByLabel("Agent name", { exact: true }).fill(name);
  await user.page
    .getByRole("textbox", { name: "What should it help with? (optional)", exact: true })
    .fill("Review release tasks. Do not contact external services.");
  await user.page
    .getByRole("dialog")
    .getByRole("button", { name: "Create agent", exact: true })
    .click();
  await expect(user.page.getByRole("dialog")).toHaveCount(0);
  await openSettings(user.page);
  await expect(user.page.getByLabel("Agent name", { exact: true })).toHaveValue(name);
}

test("selecting an agent opens its existing messages and settings keep the conversation intact", async ({
  account,
  client,
}) => {
  const agent = await createHomedAgent(account);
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
    to: { conversationId: dm.id },
  });
  const user = await client(account);
  await visit(user, undefined, "/agents");
  await user.page.getByRole("link", { name: agent.name }).click();
  await expect(user.page.getByRole("radio", { name: "Messages", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  const header = user.page
    .getByRole("region", { name: "Agent", exact: true })
    .locator("header")
    .first();
  await expect(header.getByText("Working", { exact: true })).toBeVisible();
  const avatar = await header.locator('[data-slot="agent-avatar"]').boundingBox();
  const name = await header.getByText(agent.name, { exact: true }).boundingBox();
  expect(avatar).not.toBeNull();
  expect(name).not.toBeNull();
  expect(name!.x - avatar!.x - avatar!.width).toBeGreaterThanOrEqual(0);
  expect(name!.x - avatar!.x - avatar!.width).toBeLessThanOrEqual(12);
  await expect(
    user.page.getByRole("article").filter({ hasText: "Prepare the launch review" }),
  ).toBeVisible();
  const reply = user.page.getByRole("article").filter({ hasText: "The launch summary is ready" });
  await expect(reply.getByText(agent.name, { exact: true })).toBeVisible();
  const editor = user.page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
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
  expect(new URL(user.page.url()).pathname).toBe("/agents");
  expect(new URL(user.page.url()).searchParams.get("messageId")).toBe(root.id);
  await user.page.reload();
  await expect(thread).toBeVisible();
  await visit(user, dm.id);
  await expect(user.page.getByText("Agent DM", { exact: true })).toBeVisible();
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
  const agent = await createHomedAgent(account);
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
    const editor = user.page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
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
        (response) => response.url().endsWith("/actors/save") && response.ok(),
      ),
      enabled.click(),
    ]);
    await expect(enabled).toBeChecked();
    await closeSettings(user.page);
    await user.page.getByRole("button", { name: "Start conversation", exact: true }).click();
    await expect(
      user.page.getByRole("textbox", { name: `Message ${name}`, exact: true }),
    ).toBeVisible();
    await user.page.reload();
    await expect(
      user.page.getByRole("textbox", { name: `Message ${name}`, exact: true }),
    ).toBeVisible();
  });
});

test("agents created in the app are edited, persisted and deleted, and keep the Substrate guide choice", async ({
  account,
  client,
}) => {
  let user = await client(account);

  await test.step("agent definitions and run settings can be created, edited, persisted and deleted", async () => {
    const name = `Release helper ${crypto.randomUUID()}`;
    await createAgent(user, name);
    const save = user.page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();
    await user.page.getByLabel("Agent name", { exact: true }).fill("");
    await save.click();
    await expect(user.page.getByText("Enter an agent name.", { exact: true })).toBeVisible();
    await user.page.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(user.page.getByLabel("Agent name", { exact: true })).toHaveValue(name);
    await expect(save).toBeDisabled();
    await expect(instructions(user.page)).toHaveValue(
      "Review release tasks. Do not contact external services.",
    );
    await instructions(user.page).fill("Summarize release risks only.");
    const updatedName = `${name} updated`;
    await user.page.getByLabel("Agent name", { exact: true }).fill(updatedName);
    await Promise.all([
      user.page.waitForResponse(
        (response) => response.url().endsWith("/actors/save") && response.ok(),
      ),
      save.click(),
    ]);
    const sidebar = user.page.getByRole("region", { name: "Your agents", exact: true });
    await expect(sidebar.getByRole("link", { name: updatedName, exact: true })).toBeVisible();
    await expect(sidebar.getByRole("link", { name, exact: true })).toHaveCount(0);
    await user.page.reload();
    await expect(instructions(user.page)).toHaveValue("Summarize release risks only.");

    await settingsPage(user.page, "When it runs");
    const directMessage = user.page.getByRole("switch", { name: "Direct message", exact: true });
    const enabled = await directMessage.isChecked();
    await Promise.all([
      user.page.waitForResponse(
        (response) => response.url().endsWith("/actors/triggers") && response.ok(),
      ),
      directMessage.click(),
    ]);
    await user.page.reload();
    await expect(directMessage).toBeChecked({ checked: !enabled });

    await settingsPage(user.page, "General");
    await instructions(user.page).fill("Unsaved draft");
    await closeSettings(user.page);
    const discard = user.page.getByRole("dialog", {
      name: "Discard unsaved changes?",
      exact: true,
    });
    await discard.getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(instructions(user.page)).toHaveValue("Unsaved draft");
    await closeSettings(user.page);
    await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
    await expect(settings(user.page)).toHaveCount(0);
    await openSettings(user.page);
    await expect(instructions(user.page)).toHaveValue("Summarize release risks only.");

    await user.page.getByRole("button", { name: `Delete ${updatedName}`, exact: true }).click();
    await user.page
      .getByRole("dialog", { name: `Delete ${updatedName}?`, exact: true })
      .getByRole("button", { name: "Delete agent", exact: true })
      .click();
    await expect(sidebar.getByRole("link", { name: updatedName, exact: true })).toHaveCount(0);
    const firstAgent = user.page.getByRole("heading", {
      name: "Create your first agent",
      exact: true,
    });
    await expect(firstAgent).toBeVisible();
    await user.page.reload();
    await expect(sidebar.getByText("No agents yet", { exact: true })).toBeVisible();
    await expect(firstAgent).toBeVisible();
  });

  await test.step("an agent created without the Substrate guide keeps it off in its settings", async () => {
    // A new page, as at HEAD: the previous step left this one on a deleted agent.
    user = await client(account);
    await visit(user, undefined, "/agents");
    await user.page.getByLabel("New agent", { exact: true }).first().click();
    const dialog = user.page.getByRole("dialog");
    await dialog.getByLabel("Agent name", { exact: true }).fill("Repo helper");
    const guide = dialog.getByRole("switch", { name: "Substrate guide" });
    const rules = dialog.getByRole("button", { name: "Built-in rules", exact: true });
    await expect(guide).toBeChecked();
    await expect(rules).toBeVisible();
    await guide.click();
    await expect(rules).toHaveCount(0);
    await dialog.getByRole("button", { name: "Create agent", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await openSettings(user.page);
    const savedGuide = settings(user.page).getByRole("switch", { name: "Substrate guide" });
    await expect(savedGuide).not.toBeChecked();
    // The guide belongs to the instructions, so it saves with them.
    await savedGuide.click();
    const save = settings(user.page).getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeEnabled();
    await Promise.all([
      user.page.waitForResponse(
        (response) => response.url().endsWith("/actors/save") && response.ok(),
      ),
      save.click(),
    ]);
    await user.page.reload();
    await expect(savedGuide).toBeChecked();
  });
});

test("a member adds and removes their own agent through people and members", async ({
  actors,
  client,
}) => {
  const user = await client(actors.member);
  const agent = await createHomedAgent(user.actor);
  const channel = await conversation(actors.sender, [actors.member.email]);
  await visit(user, channel.id);
  await user.page.getByRole("button", { name: "Add people and agents", exact: true }).click();
  const dialog = user.page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
  await picker.fill(actors.sender.name);
  await expect(dialog.getByRole("option").filter({ hasText: actors.sender.name })).toHaveCount(0);
  await expect(picker).toHaveAttribute("placeholder", "Search your agents");
  await picker.fill(agent.name);
  await dialog.getByRole("option").filter({ hasText: agent.name }).click();
  await dialog.getByRole("button", { name: "Add agents", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await user.page.getByRole("button", { name: "Members, 3 members", exact: true }).click();
  const row = user.page.getByRole("listitem").filter({ hasText: agent.name });
  await expect(row.locator("[tabindex='0'] .sr-only")).toHaveText(", Agent");
  await row.getByRole("button", { name: `Remove ${agent.name}`, exact: true }).click();
  await user.page
    .getByRole("dialog", { name: `Remove ${agent.name}?`, exact: true })
    .getByRole("button", { name: "Remove member", exact: true })
    .click();
  await expect(
    user.page.getByRole("button", { name: "Members, 2 members", exact: true }),
  ).toBeVisible();
});
