import { claimTurn, createAgent } from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("selected work stays open when the desktop claims the queued batch", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the renewal risks",
  });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const waiting = user.page.getByRole("list", { name: "Waiting work" });
  const details = user.page
    .getByRole("dialog", { name: "Work details", exact: true })
    .getByRole("region", { name: "Work details", exact: true });
  await waiting.getByRole("button", { name: "Review the renewal risks", exact: true }).click();
  await expect(
    details.getByText("Waiting for the desktop to pick this up", { exact: true }),
  ).toBeVisible();
  await claimTurn(account, agent, { ...source, conversationId: dm.id, threadId: null });
  await expect(details.getByRole("heading", { name: "Review the renewal risks" })).toBeVisible();
  await expect(details.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
});
