import { addAgent, createAgent, finishTurn, startTurn } from "../../test-support/agents/agent-work";
import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("a provider limit survives reload for its owner but never reaches another conversation member", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner, "Research", "claude");
  const channel = await conversation(owner, [actors.member.email]);
  await addAgent(owner, channel.id, agent.id);
  const turn = await startTurn(owner, agent, channel.id, undefined, "Review the release risks.");
  await finishTurn(owner, turn, {
    status: "needs_attention",
    attentionReason: "failed",
    error: "Weekly limit reached.",
    quotaFailure: { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" },
  });
  const user = await client(owner);
  await visit(user, channel.id);
  await expect(user.page.getByText("Usage limit reached", { exact: true }).first()).toBeVisible();
  await user.page.reload();
  await user.page.getByRole("button", { name: "View usage", exact: true }).first().click();
  const usage = user.page.getByRole("dialog", { name: "Account usage" });
  await expect(usage.getByText("This request stopped at a usage limit.")).toBeVisible();
  await expect(usage.getByText("No usage data reported", { exact: true })).toBeVisible();

  const member = await client(actors.member);
  await visit(member, channel.id);
  await expect(member.page.getByText("Review the release risks.", { exact: false })).toBeVisible();
  await expect(member.page.getByText("Usage limit reached", { exact: true })).toHaveCount(0);
  await expect(member.page.getByRole("button", { name: "View usage", exact: true })).toHaveCount(0);
});
