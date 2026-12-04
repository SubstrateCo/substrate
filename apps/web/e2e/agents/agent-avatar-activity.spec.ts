import {
  addAgent,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
  agentMention,
} from "../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test("bot avatar activity appears in both Bots and Messages, but not while idle or finished", async ({
  account,
  client,
}) => {
  test.setTimeout(30_000);
  const agent = await createAgent(account, "Release helper");
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const bots = await client(account);
  await visit(bots, undefined, "/agents", { agentId: agent.id });
  const sidebar = bots.page.getByRole("region", { name: "Your agents", exact: true });
  const header = bots.page
    .getByRole("region", { name: "Agent", exact: true })
    .locator("header")
    .first();
  await expect(sidebar.getByRole("link", { name: agent.name, exact: true })).toBeVisible();
  await expect(sidebar.getByRole("img")).toHaveCount(0);
  await expect(header.getByRole("img")).toHaveCount(0);

  const mention = await agentMention(account, channel.id, agent.id);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Review the release checklist.`,
  });
  const turn = await claimTurn(account, agent, {
    id: root.id,
    conversationId: channel.id,
    threadId: null,
  });
  await expect(sidebar.getByRole("img")).toHaveCount(1);
  await expect(header.getByRole("img", { name: "Agent is working", exact: true })).toBeVisible();
  const dot = await header
    .getByRole("img", { name: "Agent is working", exact: true })
    .boundingBox();
  const heading = await header.getByRole("heading").boundingBox();
  expect(dot).not.toBeNull();
  expect(heading).not.toBeNull();
  expect(dot!.y + dot!.height).toBeLessThanOrEqual(heading!.y + heading!.height);
  expect(dot!.x + dot!.width).toBeLessThanOrEqual(heading!.x + heading!.width);
  await expect(header.getByText("Working", { exact: true })).toBeVisible();
  await expect(
    bots.page.getByRole("button", { name: "Start conversation", exact: true }),
  ).toBeVisible();
  await captureScreenshot(bots.page, "bot-avatar-working-bots");

  const messages = await client(account);
  await visit(messages, channel.id);
  const pending = messages.page.getByRole("region", { name: "Release helper reply", exact: true });
  await expect(pending.getByRole("img", { name: "Agent is working", exact: true })).toBeVisible();
  await callTool(account, turn, "reply", {
    body: "The release checklist is ready.",
    to: { conversationId: channel.id },
  });
  const reply = messages.page
    .getByRole("article")
    .filter({ hasText: "The release checklist is ready." });
  await expect(reply.getByRole("img", { name: "Agent is working", exact: true })).toBeVisible();
  await captureScreenshot(messages.page, "bot-avatar-working-messages");
  await finishTurn(account, turn, { status: "completed", outcome: "replied" });
  await expect(reply.getByRole("button", { name: /Worked for/ })).toBeVisible();
  await expect(reply.getByRole("img")).toHaveCount(0);
  await expect(sidebar.getByRole("img")).toHaveCount(0);
  await expect(header.getByRole("img")).toHaveCount(0);
  await captureScreenshot(messages.page, "bot-avatar-finished-messages");
  await captureScreenshot(bots.page, "bot-avatar-idle-bots");
});
