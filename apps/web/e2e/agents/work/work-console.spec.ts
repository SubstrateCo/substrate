import { claimTurn, createAgent } from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("queued work follows its claim, is removed from details or the list, and running work stops", async ({
  actors,
  client,
}) => {
  test.setTimeout(30_000);
  const owner = actors.sender;
  const queued = async (bodies: string[]) => {
    const agent = await createAgent(owner);
    const dm = await post<{ id: string }>(owner, "messaging/conversations", {
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const sources: { id: string }[] = [];
    for (const body of bodies)
      sources.push(
        await post<{ id: string }>(owner, "messaging/messages", {
          conversationId: dm.id,
          threadId: sources[0]?.id,
          body,
        }),
      );
    return { agent, dm, sources };
  };
  const [claimed, removed, stopped] = await Promise.all([
    queued(["Review the renewal risks"]),
    queued(["Review the renewal risks", "Include the latest customer notes"]),
    queued(["Review the launch plan"]),
  ]);
  await claimTurn(owner, stopped.agent, {
    ...stopped.sources[0]!,
    conversationId: stopped.dm.id,
    threadId: null,
  });
  await post(owner, "messaging/messages", {
    conversationId: stopped.dm.id,
    body: "Prepare the support checklist",
  });
  // Each step opens its own page, as each of these was its own test at HEAD.
  const open = async () => {
    const user = await client(owner);
    const work = user.page.getByRole("region", { name: "Agent work", exact: true });
    return {
      user,
      work,
      waiting: work.getByRole("list", { name: "Waiting work" }),
      details: user.page
        .getByRole("dialog", { name: "Work details", exact: true })
        .getByRole("region", { name: "Work details", exact: true }),
      confirm: user.page.getByRole("dialog", { name: "Remove this work from the queue?" }),
    };
  };

  await test.step("a new agent's work starts empty and offers its messages", async () => {
    const agent = await createAgent(owner);
    const { user } = await open();
    await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
    await expect(
      user.page.getByRole("heading", { name: "Ready for the first task", exact: true }),
    ).toBeVisible();
    await user.page
      .getByRole("button", { name: `Message ${agent.name}`, exact: true })
      .last()
      .click();
    await expect(user.page.getByRole("tab", { name: "Messages", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  await test.step("a selected queued batch follows its work when the desktop claims it", async () => {
    const { user, waiting, details } = await open();
    await visit(user, undefined, "/agents", { agentId: claimed.agent.id, view: "work" });
    await waiting.getByRole("button", { name: "Review the renewal risks", exact: true }).click();
    await expect(
      details.getByText("Waiting for the desktop to pick this up", { exact: true }),
    ).toBeVisible();
    await claimTurn(owner, claimed.agent, {
      ...claimed.sources[0]!,
      conversationId: claimed.dm.id,
      threadId: null,
    });
    await expect(details.getByRole("heading", { name: "Review the renewal risks" })).toBeVisible();
    await expect(details.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await expect(
      details.getByRole("link", { name: "Open source message", exact: true }),
    ).toBeVisible();
    await expect(waiting).toHaveCount(0);
  });

  await test.step("the owner removes a queued batch from the agent work details", async () => {
    const { user, waiting, details, confirm } = await open();
    await visit(user, undefined, "/agents", { agentId: removed.agent.id, view: "work" });
    await waiting.getByRole("button", { name: "Review the renewal risks", exact: true }).click();
    await details.getByRole("button", { name: "Remove from queue" }).click();
    await expect(confirm.getByText(/all 2 inputs in this batch/)).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(details.getByText("2 inputs in this batch", { exact: true })).toBeVisible();
    await details.getByRole("button", { name: "Remove from queue" }).click();
    await confirm.getByRole("button", { name: "Remove from queue" }).click();
    await expect(waiting).toHaveCount(0);
    await expect(
      user.page.getByRole("heading", { name: "Ready for the first task", exact: true }),
    ).toBeVisible();
    await expect(user.page.getByText("This work is no longer available")).toHaveCount(0);
    await expect.poll(() => new URL(user.page.url()).searchParams.has("itemId")).toBe(false);
    await user.page.reload();
    await expect(
      user.page.getByRole("heading", { name: "Ready for the first task", exact: true }),
    ).toBeVisible();
    // The empty state offers the agent's messages, which keep the removed inputs.
    await user.page
      .getByRole("button", { name: `Message ${removed.agent.name}`, exact: true })
      .last()
      .click();
    await expect(user.page.getByRole("tab", { name: "Messages", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await visit(user, removed.dm.id);
    await expect(user.page.getByText("Review the renewal risks", { exact: true })).toBeVisible();
    await user.page.getByRole("button", { name: "1 reply", exact: true }).click();
    await expect(
      user.page.getByText("Include the latest customer notes", { exact: true }),
    ).toBeVisible();
  });

  await test.step("the owner stops running work and removes queued work from the list", async () => {
    const { user, confirm } = await open();
    await visit(user, undefined, "/agents", { agentId: stopped.agent.id, view: "work" });
    const list = user.page.getByRole("list", { name: "Waiting work", exact: true });
    await list.getByRole("button", { name: "Remove from queue", exact: true }).click();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(list.getByText("Prepare the support checklist", { exact: true })).toBeVisible();
    await list.getByRole("button", { name: "Remove from queue", exact: true }).click();
    await confirm.getByRole("button", { name: "Remove from queue", exact: true }).click();
    await expect(list).toHaveCount(0);
    const dialog = user.page.getByRole("dialog", { name: "Work details", exact: true });
    await expect(dialog).toHaveCount(0);
    const running = user.page.getByRole("list", { name: "Running work", exact: true });
    await running.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(running.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    await expect(running.getByText("Stopping", { exact: true })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await user.page.reload();
    await expect(list).toHaveCount(0);
    await expect(running.getByText("Stopping", { exact: true })).toBeVisible();
  });
});
