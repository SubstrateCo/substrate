import {
  addAgent,
  callTool,
  createAgent,
  readTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("an authorized routine edit refreshes the open schedule without adding a dock decision", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Review decisions every six hours",
  });
  const turn = await startTurn(account, agent, channel.id, source);
  const routine = await callTool(account, turn, "create_routine", {
    name: "Decision review",
    prompt: "Summarize new decisions.",
    cron: "0 */6 * * *",
    timezone: "UTC",
  });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
  await user.page.getByRole("tab", { name: "Routines", exact: true }).click();
  const routines = user.page.getByRole("list", { name: "Routines", exact: true });
  await expect(routines.getByText(routine.prompt, { exact: true })).toBeVisible();
  const url = user.page.url();
  const revisedPrompt = "Review decisions and maintain the launch checklist.";
  await callTool(account, turn, "update_routine", {
    routineId: routine.routineId,
    changes: { prompt: revisedPrompt },
  });
  await expect(routines.getByText(revisedPrompt, { exact: true })).toBeVisible();
  await expect(routines.getByText(routine.prompt, { exact: true })).toHaveCount(0);
  await expect(routines.getByText(/^Next run /)).toBeVisible();
  await expect(user.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  expect(user.page.url()).toBe(url);
  expect((await readTool(account, turn, "list_routines", {})).items[0]).toMatchObject({
    routineId: routine.routineId,
    prompt: revisedPrompt,
    approved: true,
    enabled: true,
  });
});
