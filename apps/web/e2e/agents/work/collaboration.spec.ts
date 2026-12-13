import {
  addAgent,
  agentMention,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("only the sender can reroute an undelivered mention without reposting the request", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const channel = await conversation(owner, [actors.member.email]);
  const engineer = await createAgent(owner, "Engineer");
  const reviewer = await createAgent(actors.member, "Reviewer");
  await addAgent(owner, channel.id, engineer.id);
  await addAgent(actors.member, channel.id, reviewer.id);
  const mention = await agentMention(actors.member, channel.id, reviewer.id);
  const message = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Check the release notes`,
  });
  const sender = await client(owner);
  const reader = await client(actors.member);
  await visit(sender, channel.id);
  await visit(reader, channel.id);
  await expect(reader.page.getByText("Who should handle this?")).toHaveCount(0);
  const prompt = sender.page.getByRole("status").filter({ hasText: "Who should handle this?" });
  await prompt.getByRole("button", { name: "Engineer", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await expect(
    sender.page.getByRole("article").filter({ hasText: "Check the release notes" }),
  ).toHaveCount(1);
  const turn = await claimTurn(owner, engineer, {
    id: message.id,
    conversationId: channel.id,
    threadId: null,
  });
  await finishTurn(owner, turn, { status: "completed", outcome: "silent" });
});

test("a loop checkpoint preserves its queued callback and only an explicit owner continuation releases it", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const owner = actors.sender;
  const a = await createAgent(owner, "Coordinator");
  const b = await createAgent(owner, "Reviewer");
  const channel = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "channel",
    name: "Collaboration",
  });
  for (const agent of [a, b]) await addAgent(owner, channel.id, agent.id);
  const mentions = new Map([
    [a.id, await agentMention(owner, channel.id, a.id)],
    [b.id, await agentMention(owner, channel.id, b.id)],
  ]);
  let turn = await startTurn(owner, a, channel.id);
  const rootId = turn.context.turnId;
  let next = b;
  let callback: { id: string; conversationId: string; threadId: string | null } | undefined;
  for (let step = 0; step <= 10; step++) {
    const output = await callTool(owner, turn, "reply", {
      body: `${mentions.get(next.id)} Review result ${step}`,
    });
    await finishTurn(owner, turn, { status: "completed", outcome: "replied" });
    if (step === 10) {
      expect(output.delegation).toMatchObject([{ status: "held", remainingSteps: 0 }]);
      callback = {
        id: output.messageId,
        conversationId: output.conversationId,
        threadId: output.threadId,
      };
      break;
    }
    turn = await claimTurn(owner, next, {
      id: output.messageId,
      conversationId: output.conversationId,
      threadId: output.threadId,
    });
    next = next.id === a.id ? b : a;
  }
  const user = await client(owner);
  await visit(user, undefined, "/agents");
  const inbox = user.page.getByRole("region", { name: "Needs you inbox", exact: true });
  await inbox.getByRole("button", { name: /Review paused agent collaboration/ }).click();
  await user.page.reload();
  const details = inbox.getByRole("region", { name: "Decision details", exact: true });
  await expect(details.getByText(/1 input is waiting/)).toBeVisible();
  await details.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    inbox.getByRole("button", { name: /Review paused agent collaboration/ }),
  ).toHaveCount(0);
  const stale = await owner.request.post(`/api/v1/agent-work/collaborations/${rootId}/decide`, {
    data: { organizationId: owner.organizationId, revision: 0, action: "continue" },
  });
  expect(stale.status()).toBe(409);
  const response = await owner.request.get("/api/v1/agent-work/needs-you", {
    params: { organizationId: owner.organizationId },
  });
  expect(response.ok()).toBe(true);
  expect((await response.json()).data.collaborations).toEqual([]);
  const resumed = await claimTurn(owner, next, callback!);
  await finishTurn(owner, resumed, { status: "completed", outcome: "silent" });
});
