import {
  addAgent,
  callTool,
  createAgent,
  readTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("a routine changed during approval cannot approve unseen instructions from the dock", async ({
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
  await user.page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/tasks");
  await user.page
    .getByRole("button", { name: "Needs you, 1 pending decision", exact: true })
    .click();
  const approval = user.page.getByRole("region", { name: "Routine approval", exact: true });
  const panel = user.page.getByRole("dialog", { name: "Needs you", exact: true });
  await expect(approval.getByText(routine.prompt, { exact: true })).toBeVisible();
  expect((await readTool(account, turn, "list_routines", {})).items[0]?.approved).toBe(false);
  const url = user.page.url();
  const revisedPrompt = "Review decisions and maintain the launch checklist.";
  await user.page.route(
    `**/api/v1/agent-work/routines/${routine.routineId}/approve`,
    async (route) => {
      await callTool(account, turn, "update_routine", {
        routineId: routine.routineId,
        changes: { prompt: revisedPrompt },
      });
      await route.continue();
    },
    { times: 1 },
  );
  const refused = user.page.waitForResponse(
    (response) =>
      response.url().endsWith(`/routines/${routine.routineId}/approve`) &&
      response.status() === 409,
  );
  await panel.getByRole("button", { name: "Approve routine", exact: true }).click();
  await refused;
  await expect(approval.getByText(revisedPrompt, { exact: true })).toBeVisible();
  expect((await readTool(account, turn, "list_routines", {})).items[0]?.approved).toBe(false);
  await panel.getByRole("button", { name: "Approve routine", exact: true }).click();
  await expect(user.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  expect(user.page.url()).toBe(url);
  expect((await readTool(account, turn, "list_routines", {})).items[0]?.approved).toBe(true);
});
