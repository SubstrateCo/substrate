import type { TurnEventView } from "@substrate/contracts/agent-work";

import { addAgent, createAgent, startTurn } from "../../test-support/agents/agent-work";
import { conversation, test, visit } from "../../test-support/fixtures";
import { localAgentWork } from "../../test-support/agents/local-agent-work";
import { expect } from "@playwright/test";

test("transcript shows high-level action details, distinct statuses and plan progress", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner, "Jarvis");
  const channel = await conversation(owner);
  await addAgent(owner, channel.id, agent.id);
  const turn = await startTurn(owner, agent, channel.id);
  const user = await client(owner);
  const base = {
    turnId: turn.context.turnId,
    attempt: turn.context.attempt,
    createdAt: new Date().toISOString(),
    itemId: null,
  };
  const events: TurnEventView[] = [
    {
      ...base,
      seq: 1,
      kind: "plan",
      data: { plan: { id: "p", steps: [{ text: "Inspect settings", status: "pending" }] } },
    },
    {
      ...base,
      seq: 2,
      kind: "tool_started",
      itemId: "read",
      data: { itemType: "read", title: "Read" },
    },
    {
      ...base,
      seq: 3,
      kind: "tool_updated",
      itemId: "read",
      data: {
        itemType: "read",
        title: "Read · config.ts",
        status: "paused",
        summary: "Waiting for access.",
      },
    },
    {
      ...base,
      seq: 4,
      kind: "tool_started",
      itemId: "run",
      data: { itemType: "execute", title: "Run checks" },
    },
    {
      ...base,
      seq: 5,
      kind: "tool_updated",
      itemId: "run",
      data: {
        itemType: "execute",
        title: "Run checks",
        status: "cancelled",
        summary: "Checks were cancelled.",
      },
    },
    { ...base, seq: 6, kind: "tool_completed", itemId: "run", data: { status: "cancelled" } },
    {
      ...base,
      seq: 7,
      kind: "plan",
      data: {
        plan: {
          id: "p",
          steps: [
            { text: "Inspect settings", status: "completed" },
            { text: "Apply fix", status: "in_progress" },
          ],
        },
      },
    },
  ];
  await localAgentWork(user, {
    agentId: agent.id,
    turnId: turn.context.turnId,
    text: "",
    events,
  });
  await visit(user, channel.id);
  const work = user.page.getByRole("region", { name: "Jarvis reply", exact: true });
  await work.getByRole("button", { name: /Open transcript/ }).click();
  const transcript = user.page.getByRole("complementary", { name: "Agent transcript" });
  await expect(transcript.getByText("1 of 2 complete", { exact: true })).toBeVisible();
  await transcript.getByRole("button", { name: /Plan.*1 of 2 complete/ }).click();
  await expect(transcript.getByText("Apply fix", { exact: true })).toBeVisible();
  await expect(transcript.getByText("In progress", { exact: true })).toBeVisible();
  const read = transcript.getByRole("button", { name: "Paused: Read · config.ts", exact: true });
  await expect(read).toBeVisible();
  await read.click();
  await expect(transcript.getByText("Waiting for access.", { exact: true })).toBeVisible();
  await transcript.getByRole("button", { name: /^Cancelled: Run checks/ }).click();
  await expect(transcript.getByText("Checks were cancelled.", { exact: true })).toBeVisible();
  await expect(transcript.getByText("Failed: Run checks", { exact: true })).toHaveCount(0);
});
