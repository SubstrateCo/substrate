import {
  addAgent,
  callTool,
  createAgent,
  readTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("routine approval links work from a channel and thread without approving on open", async ({
  actors,
  client,
}) => {
  test.setTimeout(45_000);
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner);
  await addAgent(owner, channel.id, agent.id);
  const root = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: channel.id,
    body: "Review decisions every six hours",
  });
  const turn = await startTurn(owner, agent, channel.id, root);
  const routine = await callTool(owner, turn, "create_routine", {
    name: "Decision review",
    prompt: "Review interactions and summarize new decisions.",
    cron: "0 */6 * * *",
    timezone: "UTC",
  });
  for (const threadId of [undefined, root.id]) {
    await callTool(owner, turn, "reply", {
      body: `Approval pending. [Open approval](${routine.approval.url})`,
      to: { conversationId: channel.id, threadId },
    });
  }
  const user = await client(owner);
  await visit(user, channel.id);
  await captureScreenshot(user.page, "routine-approval-conversation");
  await user.page
    .getByRole("main")
    .getByRole("link", { name: "Open approval", exact: true })
    .click();
  const approval = user.page.getByRole("region", { name: "Routine approval", exact: true });
  await expect(approval.getByText(routine.prompt, { exact: true })).toBeVisible();
  await expect(
    approval.getByRole("button", { name: "Approve Decision review", exact: true }),
  ).toBeVisible();
  expect((await readTool(owner, turn, "list_routines", {})).items[0]?.approved).toBe(false);
  await captureScreenshot(user.page, "routine-approval-pending");
  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await user.page.setViewportSize(viewport);
    await expect(
      approval.getByRole("heading", { name: "Decision review", exact: true }),
    ).toBeVisible();
    await expect(approval.getByText("Every 6 hours", { exact: true })).toBeVisible();
    await expect(
      approval.getByRole("button", { name: "Approve Decision review", exact: true }),
    ).toBeVisible();
    expect(await approval.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await captureScreenshot(user.page, `routine-approval-pending-${viewport.width}`);
  }
  await user.page.setViewportSize({ width: 1440, height: 900 });

  await visit(user, channel.id, "/messages", { messageId: root.id });
  await user.page
    .getByRole("complementary", { name: "Thread" })
    .getByRole("link", { name: "Open approval", exact: true })
    .click();
  await approval.getByRole("button", { name: "Approve Decision review", exact: true }).click();
  await expect(
    user.page.getByText("This routine version is already approved.", { exact: true }),
  ).toBeVisible();
  expect((await readTool(owner, turn, "list_routines", {})).items[0]?.approved).toBe(true);
  await user.page.reload();
  await expect(
    user.page.getByText("This routine version is already approved.", { exact: true }),
  ).toBeVisible();
  await expect(
    approval.getByRole("button", { name: "Approve Decision review", exact: true }),
  ).toHaveCount(0);

  const changed = await callTool(owner, turn, "update_routine", {
    routineId: routine.routineId,
    changes: { prompt: "Review interactions, maintain to-dos and summarize new decisions." },
  });
  await user.page.reload();
  await expect(
    user.page.getByText("This approval link is for an older version.", { exact: false }),
  ).toBeVisible();
  await expect(approval.getByText(changed.prompt, { exact: true })).toBeVisible();
  expect((await readTool(owner, turn, "list_routines", {})).items[0]?.approved).toBe(false);

  await callTool(owner, turn, "delete_routine", { routineId: routine.routineId });
  await user.page.reload();
  await expect(user.page.getByText("Routine approval unavailable", { exact: true })).toBeVisible();
  await user.page.getByRole("button", { name: "All routines", exact: true }).click();
  await expect(user.page.getByText("No routines yet", { exact: true })).toBeVisible();
});
