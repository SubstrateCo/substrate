import {
  addAgent,
  callTool,
  createAgent,
  finishTurn,
  claimTurn,
  proposeTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { detail, project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test("a question resolved on another page clears the dock without losing either draft", async ({
  actors,
  client,
}) => {
  const agent = await createAgent(actors.sender, "Scout");
  const channel = await conversation(actors.sender, [actors.member.email]);
  await addAgent(actors.sender, channel.id, agent.id);
  const source = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Prepare the launch audience",
  });
  const turn = await startTurn(actors.sender, agent, channel.id, source);
  await callTool(actors.sender, turn, "reply", {
    body: "One decision before I continue.",
    ask: {
      question: "Which accounts should I include?",
      options: [{ label: "All accounts" }, { label: "Launch accounts" }],
    },
  });
  await finishTurn(actors.sender, turn, { status: "completed", outcome: "asked" });
  const [first, other, member] = await Promise.all([
    client(actors.sender),
    client(actors.sender),
    client(actors.member),
  ]);
  await visit(first, channel.id);
  await visit(other, undefined, "/tasks");
  await visit(member, channel.id);
  await expect(member.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  await expect(
    member.page.getByText("Which accounts should I include?", { exact: true }),
  ).toHaveCount(0);
  const composer = first.page.getByRole("textbox", {
    name: `Message ${channel.name}`,
    exact: true,
  });
  await composer.fill("Keep this launch draft.");
  await first.page.locator("[data-workspace-attention-dock]").click();
  await first.page
    .getByRole("textbox", { name: "Your own answer", exact: true })
    .fill("Only the launch accounts in Europe.");
  await first.page.getByRole("button", { name: "Close needs you", exact: true }).click();
  await first.page.locator("[data-workspace-attention-dock]").click();
  await expect(
    first.page.getByRole("textbox", { name: "Your own answer", exact: true }),
  ).toHaveValue("Only the launch accounts in Europe.");
  await other.page.locator("[data-workspace-attention-dock]").click();
  await other.page.getByRole("radio", { name: "Launch accounts", exact: true }).check();
  await other.page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(other.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  await expect(first.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  await expect(first.page.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
  await expect(composer).toHaveText("Keep this launch draft.");
});

test("flipping decisions and switching agents keep answers, while remote resolution never advances approval", async ({
  account,
  client,
}) => {
  const setup = async (name: string) => {
    const agent = await createAgent(account, name);
    const dm = await post<{ id: string }>(account, "messaging/conversations", {
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const source = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: dm.id,
      body: "Prepare the launch",
    });
    const turn = await claimTurn(account, agent, {
      ...source,
      conversationId: dm.id,
      threadId: null,
    });
    return { agent, dm, turn };
  };
  const atlas = await setup("Atlas");
  const created = await project(account);
  const task = await callTool(account, atlas.turn, "create_task", {
    projectId: created.entityId,
    title: "Old launch checklist",
  });
  await proposeTool(account, atlas.turn, "delete_records", {
    recordType: "task",
    recordIds: [task.id],
  });
  const taskIds = async () =>
    (await detail(account, created.entityId)).tasks.map((entry) => entry.entityId);
  await callTool(account, atlas.turn, "reply", {
    body: "Which accounts should I include?",
    ask: {
      question: "Which accounts?",
      options: [{ label: "Launch accounts" }, { label: "All accounts" }],
    },
  });
  await finishTurn(account, atlas.turn, { status: "completed", outcome: "asked" });
  const scout = await setup("Scout");
  await callTool(account, scout.turn, "reply", {
    body: "Which region should I research?",
    ask: { question: "Which region?", options: [{ label: "Europe" }, { label: "All regions" }] },
  });
  await finishTurn(account, scout.turn, { status: "completed", outcome: "asked" });
  const [user, remote] = await Promise.all([client(account), client(account)]);
  await visit(user, atlas.dm.id);
  await user.page.locator("[data-workspace-attention-dock]").click();
  const panel = user.page.getByRole("dialog", { name: "Needs you", exact: true });
  const rail = panel.getByRole("navigation", { name: "Agents needing you" });
  await expect(panel.getByRole("heading", { name: "Delete 1 task", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Next decision", exact: true }).click();
  const answer = panel.getByRole("textbox", { name: "Your own answer", exact: true });
  await answer.fill("Launch accounts in Europe.");
  await rail.getByRole("button", { name: "Scout, 1 pending decision", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Which region?", exact: true })).toBeVisible();
  await rail.getByRole("button", { name: "Atlas, 2 pending decisions", exact: true }).click();
  await expect(answer).toHaveValue("Launch accounts in Europe.");
  await panel.getByRole("button", { name: "Previous decision", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Delete all", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Next decision", exact: true }).click();
  await expect(answer).toHaveValue("Launch accounts in Europe.");

  await visit(remote, undefined, "/tasks");
  await remote.page.locator("[data-workspace-attention-dock]").click();
  const remotePanel = remote.page.getByRole("dialog", { name: "Needs you", exact: true });
  await remotePanel.getByRole("button", { name: "Next decision", exact: true }).click();
  await remotePanel.getByRole("radio", { name: "Launch accounts", exact: true }).check();
  await remotePanel.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Your own answer", exact: true })).toHaveCount(0);
  await expect(panel.getByText("Done", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Delete all", exact: true })).toHaveCount(0);
  expect(await taskIds()).toContain(task.id);
  await panel.getByRole("button", { name: "Review next decision", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Delete all", exact: true })).toBeVisible();
  expect(await taskIds()).toContain(task.id);
});
