import {
  addAgent,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("work console exposes queued inputs, blockers, responses and results without opening a transcript", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner, "ChiefBot");
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const send = (body: string) =>
    post<{ id: string }>(owner, "messaging/messages", { conversationId: dm.id, body });
  const source = await send("Prepare the launch checklist");
  const completed = await claimTurn(owner, agent, {
    ...source,
    conversationId: dm.id,
    threadId: null,
  });
  await callTool(owner, completed, "reply", {
    body: "The launch checklist is ready. Review the owners and dates before Friday.",
  });
  await finishTurn(owner, completed, { status: "completed", outcome: "replied" });

  const channel = await conversation(owner);
  await addAgent(owner, channel.id, agent.id);
  const questionTurn = await startTurn(
    owner,
    agent,
    channel.id,
    undefined,
    "Confirm the launch audience",
  );
  await callTool(owner, questionTurn, "reply", {
    body: "One decision before I prepare the announcement.",
    ask: {
      question: "Who should receive the launch update?",
      options: [{ label: "Everyone" }, { label: "Project owners" }],
    },
  });
  await finishTurn(owner, questionTurn, { status: "completed", outcome: "asked" });

  const runningSource = await send("Review the launch plan");
  const running = await claimTurn(owner, agent, {
    ...runningSource,
    conversationId: dm.id,
    threadId: null,
  });
  await callTool(owner, running, "reply", {
    body: "I found the launch plan. I’m reviewing the open risks next.",
  });
  await send("Summarize customer feedback");
  await send("Include renewal risks and the next steps");
  const user = await client(owner);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const work = user.page.getByRole("region", { name: "Agent work", exact: true });
  await expect(work.getByRole("list", { name: "Needs you work" })).toBeVisible();
  await expect(work.getByRole("list", { name: "Running work" })).toBeVisible();
  const waiting = work.getByRole("list", { name: "Waiting work" });
  await expect(waiting.getByText("Summarize customer feedback", { exact: true })).toBeVisible();
  await expect(waiting.getByText(/2 inputs/)).toBeVisible();

  await waiting.getByRole("button", { name: /Summarize customer feedback/ }).click();
  const details = work.getByRole("region", { name: "Work details", exact: true });
  await expect(details.getByText("Waiting for earlier work", { exact: true })).toBeVisible();
  await expect(details.getByRole("link", { name: /Source message/ })).toHaveCount(2);
  expect(new URL(user.page.url()).searchParams.get("itemId")).toBeTruthy();
  await user.page.reload();
  await expect(details.getByRole("heading", { name: "Summarize customer feedback" })).toBeVisible();
  await details.getByRole("button", { name: "Open earlier work" }).click();
  await expect(details.getByRole("heading", { name: "Review the launch plan" })).toBeVisible();
  await expect(details.getByRole("link", { name: "Published reply" })).toBeVisible();
  await expect(user.page.getByRole("complementary", { name: /Transcript/ })).toHaveCount(0);
  await details.getByRole("button", { name: "Close work details" }).click();

  await work.getByRole("list", { name: "Needs you work" }).getByRole("button").click();
  await expect(
    details.getByText("Who should receive the launch update?", { exact: true }),
  ).toBeVisible();
  await details.getByRole("radio", { name: "Project owners", exact: true }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(work.getByRole("list", { name: "Needs you work" })).toHaveCount(0);

  await work
    .getByRole("list", { name: "Work history" })
    .getByRole("button", { name: /Prepare the launch checklist/ })
    .click();
  await expect(details.getByRole("link", { name: "Published reply" })).toBeVisible();

  await user.page.setViewportSize({ width: 720, height: 900 });
  await expect(
    details.getByRole("heading", { name: "Prepare the launch checklist" }),
  ).toBeVisible();
  await expect(user.page.getByRole("dialog", { name: "Work details", exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Close work details" }).click();
  await expect(work.getByRole("list", { name: "Work history" })).toBeVisible();
  expect(
    await user.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await user.page.setViewportSize({ width: 390, height: 844 });
  await work
    .getByRole("list", { name: "Work history" })
    .getByRole("button", { name: /Prepare the launch checklist/ })
    .click();
  await expect(details.getByRole("link", { name: "Published reply" })).toBeVisible();
  expect(
    await user.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});

test("queued work follows its claim, is removed from details or the list, and running work stops", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const queued = async (bodies: string[]) => {
    const agent = await createAgent(owner);
    const dm = await post<{ id: string }>(owner, "messaging/conversations", {
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const sources = [];
    for (const body of bodies)
      sources.push(
        await post<{ id: string }>(owner, "messaging/messages", { conversationId: dm.id, body }),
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
      details: work.getByRole("region", { name: "Work details", exact: true }),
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
    await expect(user.page.getByRole("radio", { name: "Messages", exact: true })).toBeChecked();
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
    await expect(user.page.getByRole("radio", { name: "Messages", exact: true })).toBeChecked();
    await visit(user, removed.dm.id);
    await expect(user.page.getByText("Review the renewal risks", { exact: true })).toBeVisible();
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
