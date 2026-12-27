import {
  callTool,
  createAgent,
  finishTurn,
  claimTurn,
  proposeTool,
} from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { detail, project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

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
  const task = (
    await callTool(account, atlas.turn, "create_tasks", {
      records: [{ projectId: created.entityId, title: "Old launch checklist" }],
    })
  ).records[0]!.detail;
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
  const deletion = panel.getByRole("button", { name: "Delete all", exact: true });
  await expect(deletion).toBeEnabled();
  await panel.getByRole("button", { name: "Next decision", exact: true }).click();
  const answer = panel.getByRole("textbox", { name: "Your own answer", exact: true });
  await answer.fill("Launch accounts in Europe.");
  await rail.getByRole("button", { name: "Scout, 1 pending decision", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Which region?", exact: true })).toBeVisible();
  await rail.getByRole("button", { name: "Atlas, 2 pending decisions", exact: true }).click();
  await expect(answer).toHaveValue("Launch accounts in Europe.");
  await panel.getByRole("button", { name: "Previous decision", exact: true }).click();
  await expect(deletion).toBeVisible();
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
  await expect(deletion).toHaveCount(0);
  expect(await taskIds()).toContain(task.id);
  await panel.getByRole("button", { name: "Review next decision", exact: true }).click();
  await expect(deletion).toBeEnabled();
  expect(await taskIds()).toContain(task.id);
});
