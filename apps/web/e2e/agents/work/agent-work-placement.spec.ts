import {
  addAgent,
  agentMention,
  callTool,
  createAgent,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

test("claimed work keeps one accessible control as a reply moves it into a thread", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Reply helper");
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const mention = await agentMention(account, channel.id, agent.id);
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: `${mention} Please check this.`,
  });
  const user = await client(account);
  await visit(user, channel.id);
  const activity = user.page.getByRole("button", { name: "1 working", exact: true });
  await expect(activity).toHaveCount(0);
  const pending = user.page.getByRole("dialog", {
    name: "Agents working",
    exact: true,
  });
  const runs = pending.getByRole("list", { name: `Work by ${agent.name}`, exact: true });
  const run = runs.getByRole("listitem", {
    name: `${channel.name} › Please check this.`,
    exact: true,
  });
  const expectOneRun = async () => {
    await expect(runs.getByRole("listitem")).toHaveCount(1);
    await expect(run.getByRole("button", { name: "Stop run", exact: true })).toBeVisible();
  };
  const headers = { "x-substrate-installation": agent.installationId };
  const device = { organizationId: account.organizationId, installationId: agent.installationId };
  const claimed = z.object({
    data: z.object({
      turns: z.array(z.object({ turn: z.object({ id: z.string(), attempt: z.number() }) })),
    }),
  });
  let turn: { id: string; attempt: number } | undefined;
  await expect
    .poll(async () => {
      const response = await account.request.post("/api/v1/agent-work/host/reconcile", {
        headers,
        data: device,
      });
      expect(response.ok(), await response.text()).toBe(true);
      turn = claimed.parse(await response.json()).data.turns[0]?.turn;
      return !!turn;
    })
    .toBe(true);
  await activity.click();
  await expectOneRun();
  const started = await account.request.post(`/api/v1/agent-work/host/turns/${turn!.id}/start`, {
    headers,
    data: { ...device, attempt: turn!.attempt },
  });
  expect(started.ok()).toBe(true);
  await expectOneRun();
  const progress = await account.request.post(
    `/api/v1/agent-work/host/turns/${turn!.id}/progress`,
    {
      headers,
      data: {
        ...device,
        attempt: turn!.attempt,
        sourceMessages: [
          {
            messageId: source.id,
            conversationId: channel.id,
            threadId: null,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    },
  );
  expect(progress.ok()).toBe(true);
  await callTool(
    account,
    { agent, context: { turnId: turn!.id, attempt: turn!.attempt } },
    "reply",
    {
      body: "I checked it.",
      to: { conversationId: channel.id, threadId: source.id },
    },
  );
  // Moving work into a thread must not remove or duplicate its workspace control.
  await expectOneRun();
  await visit(user, channel.id, "/messages", { messageId: source.id });
  await expect(
    user.page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("article")
      .filter({ hasText: "I checked it." }),
  ).toBeVisible();
  await activity.click();
  await expectOneRun();
});
