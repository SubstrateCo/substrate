import { staleProposalError } from "@substrate/contracts/agent-work";

import {
  addAgent,
  callTool,
  createAgent,
  proposeTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { detail, project } from "../../test-support/tasks";
import { expect } from "@playwright/test";

test("a target changed during dock approval survives until a fresh proposal is reviewed and approved", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Delete the old launch checklist",
  });
  const turn = await startTurn(account, agent, channel.id, source);
  const created = await project(account);
  const task = (
    await callTool(account, turn, "create_tasks", {
      records: [{ projectId: created.entityId, title: "Old launch checklist" }],
    })
  ).records[0]!.detail;
  const propose = () =>
    proposeTool(account, turn, "delete_records", {
      recordType: "task",
      recordIds: [task.id],
    });
  const requestId = await propose();
  const tasks = async () => (await detail(account, created.entityId)).tasks;
  const user = await client(account);
  await user.page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/tasks");
  await user.page
    .getByRole("button", { name: "Needs you, 1 pending decision", exact: true })
    .click();
  const approval = user.page.getByRole("region", { name: `${agent.name} proposes`, exact: true });
  const panel = user.page.getByRole("dialog", { name: "Needs you", exact: true });
  await expect(approval.getByRole("link", { name: task.title, exact: true })).toBeVisible();
  expect((await tasks()).map((entry) => entry.entityId)).toContain(task.id);
  const url = user.page.url();
  const revisedTitle = "Launch checklist with new decisions";
  await user.page.route(
    `**/api/v1/agent-work/requests/${requestId}/approve`,
    async (route) => {
      await post(account, "tasks/mutations", {
        organizationId: account.organizationId,
        action: "updateTask",
        projectEntityId: created.entityId,
        taskEntityId: task.id,
        title: revisedTitle,
      });
      await route.continue();
    },
    { times: 1 },
  );
  const refused = user.page.waitForResponse(
    (response) =>
      response.url().endsWith(`/requests/${requestId}/approve`) &&
      response.request().method() === "POST",
  );
  await panel.getByRole("button", { name: "Delete all", exact: true }).click();
  const response = await refused;
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    data: { status: "failed", outcome: { status: "failed", error: staleProposalError } },
  });
  await expect(user.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  expect(await tasks()).toEqual(
    expect.arrayContaining([expect.objectContaining({ entityId: task.id, title: revisedTitle })]),
  );
  const freshRequestId = await propose();
  expect(freshRequestId).not.toBe(requestId);
  await user.page
    .getByRole("button", { name: "Needs you, 1 pending decision", exact: true })
    .click();
  await expect(approval.getByRole("link", { name: revisedTitle, exact: true })).toBeVisible();
  expect((await tasks()).map((entry) => entry.entityId)).toContain(task.id);
  const executed = user.page.waitForResponse(
    (result) =>
      result.url().endsWith(`/requests/${freshRequestId}/approve`) &&
      result.request().method() === "POST",
  );
  await panel.getByRole("button", { name: "Delete all", exact: true }).click();
  const result = await executed;
  expect(result.status()).toBe(200);
  expect(await result.json()).toMatchObject({
    data: { status: "executed", outcome: { status: "executed" } },
  });
  await expect(user.page.locator("[data-workspace-attention-dock]")).toHaveCount(0);
  await expect
    .poll(async () => (await tasks()).map((entry) => entry.entityId))
    .not.toContain(task.id);
  expect(user.page.url()).toBe(url);
});
