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
    name: "Agents in this conversation",
    exact: true,
  });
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
  await expect(pending.getByRole("button", { name: /^Starting/ })).toBeVisible();
  const started = await account.request.post(`/api/v1/agent-work/host/turns/${turn!.id}/start`, {
    headers,
    data: { ...device, attempt: turn!.attempt },
  });
  expect(started.ok()).toBe(true);
  await expect(pending.getByRole("button", { name: /^Working ·/ })).toBeVisible();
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
  // The reply is in the source's thread, so the work leaves the channel's top level.
  await expect(pending).toHaveCount(0);
  await expect(activity).toHaveCount(1);
  await visit(user, channel.id, "/messages", { messageId: source.id });
  await expect(
    user.page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("article")
      .filter({ hasText: "I checked it." }),
  ).toBeVisible();
  await expect(activity).toHaveCount(1);
  await activity.click();
  await expect(
    user.page
      .getByRole("dialog", { name: "Agents in this thread", exact: true })
      .getByRole("button", { name: "Stop run", exact: true }),
  ).toBeVisible();
});
