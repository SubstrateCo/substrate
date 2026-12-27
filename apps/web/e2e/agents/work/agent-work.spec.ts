import { addAgent, createAgent, startTurn } from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

test("a native answer that arrives after the agent stops waiting does not reopen the request", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const agent = await createAgent(account);
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Please check the files",
  });
  const turn = await startTurn(account, agent, channel.id, root);
  const device = { organizationId: account.organizationId, installationId: agent.installationId };
  const headers = { "x-substrate-installation": agent.installationId };
  const openedResponse = await account.request.post("/api/v1/agent-work/device/requests", {
    headers,
    data: {
      ...device,
      turnId: turn.context.turnId,
      epoch: 1,
      kind: "permission",
      mode: "blocking",
      nativeRequestId: "check-files",
      anchorMessageId: root.id,
      conversationId: channel.id,
      payload: {
        type: "approval",
        title: "Allow reading files?",
        detail: "Read the launch notes",
        options: [{ id: "once", label: "Allow once", style: "approve" }],
      },
    },
  });
  expect(openedResponse.ok(), await openedResponse.text()).toBe(true);
  const { data: opened } = z
    .object({ data: z.object({ id: z.uuid() }) })
    .parse(await openedResponse.json());
  await visit(user, channel.id);
  await user.page.locator("[data-workspace-attention-dock]").click();
  const card = user.page.getByRole("region", { name: "Allow reading files?", exact: true });
  const held = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  const respondPath = `/api/v1/agent-work/requests/${opened.id}/respond`;
  await user.page.route(`**${respondPath}`, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    answered.resolve();
    await held.promise;
    await route.fulfill({ response });
  });
  await user.page
    .getByRole("dialog", { name: "Needs you", exact: true })
    .getByRole("button", { name: "Allow once", exact: true })
    .click();
  try {
    await answered.promise;
    const closed = await account.request.post("/api/v1/agent-work/device/requests/close", {
      headers,
      data: {
        ...device,
        requestId: opened.id,
        status: "orphaned",
      },
    });
    expect(closed.ok(), await closed.text()).toBe(true);
    const delivered = user.page.waitForResponse(
      (response) => new URL(response.url()).pathname === respondPath,
    );
    held.resolve();
    const response = await delivered;
    expect(response.ok()).toBe(true);
    await response.finished();
  } finally {
    held.resolve();
  }
  const status = await account.request.get(`/api/v1/agent-work/device/requests/${opened.id}`, {
    headers,
    params: device,
  });
  expect(status.ok(), await status.text()).toBe(true);
  expect((await status.json()).data).toMatchObject({ status: "undelivered" });
  await expect(card).toHaveCount(0);
  await expect(user.page.getByRole("link", { name: "Agents, needs you" })).toHaveCount(0);
});
