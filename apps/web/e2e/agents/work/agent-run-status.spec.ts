import {
  addAgent,
  agentMention,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
} from "../../test-support/agents/agent-work";
import { localAgentWork } from "../../test-support/agents/local-agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("the global indicator keeps owner-only transcript and stop controls across apps", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner, [actors.member.email]);
  await addAgent(owner, channel.id, agent.id);
  const mention = await agentMention(owner, channel.id, agent.id);
  const root = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Summarize the launch risks.`,
  });
  const turn = await claimTurn(owner, agent, {
    id: root.id,
    conversationId: channel.id,
    threadId: null,
  });
  const user = await client(owner);
  await visit(user, channel.id);
  await user.page.goto("/settings/user");
  await user.page.getByRole("button", { name: "1 working", exact: true }).click();
  const activity = user.page.getByRole("dialog", {
    name: "Agents working",
    exact: true,
  });
  await expect(activity.getByRole("button", { name: /^Working ·/ })).toHaveCount(0);
  await activity.getByRole("button", { name: "Open transcript", exact: true }).click();
  const transcript = user.page.getByRole("dialog", { name: "Agent transcript" });
  await expect(transcript.getByText("The transcript is on another desktop")).toBeVisible();
  await user.page.getByRole("button", { name: "Close transcript", exact: true }).click();

  const member = await client(actors.member);
  await visit(member, channel.id);
  await member.page.getByRole("button", { name: "1 working", exact: true }).click();
  const shared = member.page.getByRole("dialog", {
    name: "Agents working",
    exact: true,
  });
  await expect(shared.getByText(agent.name, { exact: true })).toBeVisible();
  await expect(shared.getByRole("button", { name: "Stop run", exact: true })).toHaveCount(0);
  await expect(shared.getByRole("button", { name: /Open transcript/ })).toHaveCount(0);

  await user.page.goto("/tasks");
  await user.page.getByRole("button", { name: "1 working", exact: true }).click();
  const stop = activity.getByRole("button", { name: "Stop run", exact: true });
  await stop.click();
  await expect(stop).toBeDisabled();
  await finishTurn(owner, turn, { status: "cancelled", interruption: "stop" });
  await expect(user.page.getByRole("button", { name: "1 working", exact: true })).toHaveCount(0);
});

test("a queued run becomes quiet without leaving a live control in the conversation", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner);
  await addAgent(owner, channel.id, agent.id);
  const mention = await agentMention(owner, channel.id, agent.id);
  const root = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Check the release notes.`,
  });
  const user = await client(owner);
  await visit(user, channel.id);
  const active = user.page.getByRole("button", { name: "1 working", exact: true });
  await expect(active).toHaveCount(0);
  const activity = user.page.getByRole("dialog", {
    name: "Agents working",
    exact: true,
  });
  const turn = await claimTurn(owner, agent, {
    id: root.id,
    conversationId: channel.id,
    threadId: null,
  });
  await active.click();
  await expect(activity.getByText(/Working ·/)).toBeVisible();
  await finishTurn(owner, turn, { status: "completed", outcome: "silent" });
  await expect(active).toHaveCount(0);
  await expect(user.page.getByText("Check the release notes.", { exact: false })).toBeVisible();
});

test("a published result keeps its run's local transcript link after completion", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner);
  await addAgent(owner, channel.id, agent.id);
  const mention = await agentMention(owner, channel.id, agent.id);
  const root = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Review the launch risks.`,
  });
  const turn = await claimTurn(owner, agent, {
    id: root.id,
    conversationId: channel.id,
    threadId: null,
  });
  const user = await client(owner);
  await localAgentWork(user, {
    agentId: agent.id,
    turnId: turn.context.turnId,
    text: "I reviewed the launch risks.",
  });
  await visit(user, channel.id);
  await callTool(owner, turn, "reply", {
    body: "Confirm an owner for the security review.",
    topLevel: true,
    to: { conversationId: channel.id },
  });
  await finishTurn(owner, turn, { status: "completed", outcome: "replied" });
  const result = user.page
    .getByRole("article")
    .filter({ hasText: "Confirm an owner for the security review." });
  await result.getByRole("button", { name: /Open transcript/ }).click();
  const transcript = user.page.getByRole("complementary", { name: "Agent transcript" });
  await expect(transcript.getByText("I reviewed the launch risks.", { exact: true })).toBeVisible();
});
