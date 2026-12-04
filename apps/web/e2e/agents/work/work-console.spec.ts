import {
  addAgent,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("work console exposes queued inputs, blockers, responses and results without opening a transcript", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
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
  await captureScreenshot(user.page, "work-current");

  await waiting.getByRole("button", { name: /Summarize customer feedback/ }).click();
  const details = work.getByRole("region", { name: "Work details", exact: true });
  await expect(details.getByText("Waiting for earlier work", { exact: true })).toBeVisible();
  await expect(details.getByRole("link", { name: /Source message/ })).toHaveCount(2);
  expect(new URL(user.page.url()).searchParams.get("itemId")).toBeTruthy();
  await captureScreenshot(user.page, "work-queue-details");
  await user.page.reload();
  await expect(details.getByRole("heading", { name: "Summarize customer feedback" })).toBeVisible();
  await details.getByRole("button", { name: "Open earlier work" }).click();
  await expect(details.getByRole("heading", { name: "Review the launch plan" })).toBeVisible();
  await expect(details.getByRole("link", { name: "Published reply" })).toBeVisible();
  await expect(user.page.getByRole("complementary", { name: /Transcript/ })).toHaveCount(0);
  await captureScreenshot(user.page, "work-running-details");
  await details.getByRole("button", { name: "Close work details" }).click();

  await work.getByRole("list", { name: "Needs you work" }).getByRole("button").click();
  await expect(
    details.getByText("Who should receive the launch update?", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "work-needs-you");
  await details.getByRole("radio", { name: "Project owners", exact: true }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(work.getByRole("list", { name: "Needs you work" })).toHaveCount(0);

  await work
    .getByRole("list", { name: "Work history" })
    .getByRole("button", { name: /Prepare the launch checklist/ })
    .click();
  await expect(details.getByRole("link", { name: "Published reply" })).toBeVisible();
  await captureScreenshot(user.page, "work-history");

  await user.page.setViewportSize({ width: 720, height: 900 });
  await expect(
    details.getByRole("heading", { name: "Prepare the launch checklist" }),
  ).toBeVisible();
  await expect(user.page.getByRole("dialog", { name: "Work details", exact: true })).toBeVisible();
  await captureScreenshot(user.page, "work-narrow-details");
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
  await captureScreenshot(user.page, "work-mobile-details");
});

test("a selected queued batch follows its work when the desktop claims it", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the renewal risks",
  });
  const user = await client(owner);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const work = user.page.getByRole("region", { name: "Agent work", exact: true });
  await work
    .getByRole("list", { name: "Waiting work" })
    .getByRole("button", { name: "Review the renewal risks", exact: true })
    .click();
  const details = work.getByRole("region", { name: "Work details", exact: true });
  await expect(
    details.getByText("Waiting for the desktop to pick this up", { exact: true }),
  ).toBeVisible();
  await claimTurn(owner, agent, { ...source, conversationId: dm.id, threadId: null });
  await expect(details.getByRole("heading", { name: "Review the renewal risks" })).toBeVisible();
  await expect(details.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(
    details.getByRole("link", { name: "Open source message", exact: true }),
  ).toBeVisible();
  await expect(work.getByRole("list", { name: "Waiting work" })).toHaveCount(0);
});

test("the owner removes a queued batch from the agent work details", async ({ actors, client }) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  for (const body of ["Review the renewal risks", "Include the latest customer notes"]) {
    await post(owner, "messaging/messages", { conversationId: dm.id, body });
  }
  const user = await client(owner);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const work = user.page.getByRole("region", { name: "Agent work", exact: true });
  const waiting = work.getByRole("list", { name: "Waiting work" });
  await waiting.getByRole("button", { name: "Review the renewal risks", exact: true }).click();
  const details = work.getByRole("region", { name: "Work details", exact: true });
  await details.getByRole("button", { name: "Remove from queue" }).click();
  const dialog = user.page.getByRole("dialog", { name: "Remove this work from the queue?" });
  await expect(dialog.getByText(/all 2 inputs in this batch/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(details.getByText("2 inputs in this batch", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Remove from queue" }).click();
  await dialog.getByRole("button", { name: "Remove from queue" }).click();
  await expect(waiting).toHaveCount(0);
  await expect(work.getByText("Ready for the first task")).toBeVisible();
  await user.page.reload();
  await expect(work.getByText("Ready for the first task")).toBeVisible();
  await visit(user, dm.id);
  await expect(user.page.getByText("Review the renewal risks", { exact: true })).toBeVisible();
  await expect(
    user.page.getByText("Include the latest customer notes", { exact: true }),
  ).toBeVisible();
});

test("the owner stops running work and removes queued work directly from the list", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Atlas");
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the launch plan",
  });
  await claimTurn(account, agent, { ...source, conversationId: dm.id, threadId: null });
  await post(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Prepare the support checklist",
  });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const waiting = user.page.getByRole("list", { name: "Waiting work", exact: true });
  await waiting.getByRole("button", { name: "Remove from queue", exact: true }).click();
  const confirm = user.page.getByRole("dialog", { name: "Remove this work from the queue?" });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(waiting.getByText("Prepare the support checklist", { exact: true })).toBeVisible();
  await waiting.getByRole("button", { name: "Remove from queue", exact: true }).click();
  await confirm.getByRole("button", { name: "Remove from queue", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  await expect(user.page.getByRole("dialog", { name: "Work details", exact: true })).toHaveCount(0);
  const running = user.page.getByRole("list", { name: "Running work", exact: true });
  await running.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(running.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(running.getByText("Stopping", { exact: true })).toBeVisible();
  await expect(user.page.getByRole("dialog", { name: "Work details", exact: true })).toHaveCount(0);
  await user.page.reload();
  await expect(waiting).toHaveCount(0);
  await expect(running.getByText("Stopping", { exact: true })).toBeVisible();
});
