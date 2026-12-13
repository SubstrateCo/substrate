import {
  addAgent,
  callTool,
  claimTurn,
  createAgent,
  finishTurn,
  proposeTool,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { detail, project } from "../../test-support/tasks";
import { expect } from "@playwright/test";
import { z } from "zod";

async function ownerMessage(
  actor: Parameters<typeof conversation>[0],
  conversationId: string,
  body: string,
) {
  return post<{ id: string }>(actor, "messaging/messages", { conversationId, body });
}

test("agent answers, messages and task activity keep their state, attribution and source links", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  let user = await client(owner);

  await test.step("a native answer that arrives after the agent stops waiting does not reopen the request", async () => {
    const agent = await createAgent(owner);
    const channel = await conversation(owner);
    await addAgent(owner, channel.id, agent.id);
    const root = await ownerMessage(owner, channel.id, "Please check the files");
    const turn = await startTurn(owner, agent, channel.id, root);
    const device = { organizationId: owner.organizationId, installationId: agent.installationId };
    const headers = { "x-substrate-installation": agent.installationId };
    const openedResponse = await owner.request.post("/api/v1/agent-work/device/requests", {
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
    await user.page
      .getByRole("dialog", { name: "Needs you", exact: true })
      .getByRole("button", { name: "Allow once", exact: true })
      .click();
    await expect(card).toHaveCount(0);
    const closed = await owner.request.post("/api/v1/agent-work/device/requests/close", {
      headers,
      data: {
        ...device,
        requestId: opened.id,
        status: "orphaned",
      },
    });
    expect(closed.ok(), await closed.text()).toBe(true);
    await expect(card).toHaveCount(0);
    await expect(user.page.getByRole("link", { name: "Agents, needs you" })).toHaveCount(0);
  });

  await test.step("agent messages and task activity retain attribution and source links", async () => {
    user = await client(owner);
    const agent = await createAgent(owner);
    const [channel, created] = await Promise.all([conversation(owner), project(owner)]);
    await addAgent(owner, channel.id, agent.id);
    const root = await ownerMessage(owner, channel.id, "Please report progress");
    const turn = await startTurn(owner, agent, channel.id, root);
    await visit(user, channel.id, "/messages", { messageId: root.id });
    const reply = await callTool(owner, turn, "reply", {
      body: "Agent progress report",
      to: { conversationId: channel.id, threadId: root.id },
    });
    const article = user.page
      .getByRole("complementary", { name: "Thread" })
      .getByRole("article")
      .filter({ hasText: "Agent progress report" });
    await expect(article.getByText(agent.name, { exact: true })).toBeVisible();
    const task = await callTool(owner, turn, "create_task", {
      projectId: created.entityId,
      title: "Agent follow-up",
      sourceMessageId: reply.messageId,
    });
    await visit(user, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
    const activity = user.page.getByRole("region", { name: "Task activity", exact: true });
    // Activity starts folded in record panels.
    await activity.getByRole("button", { name: "Activity", exact: true }).click();
    await expect(
      activity.getByText(`${agent.name} on behalf of ${owner.name}`, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      user.page.getByRole("link", {
        name: `Created from a discussion · ${channel.name}`,
        exact: true,
      }),
    ).toBeVisible();
    const { conversationId: discussionId } = await post<{ conversationId: string }>(
      owner,
      "context/discussion",
      { organizationId: owner.organizationId, entityId: task.id },
    );
    const question = await ownerMessage(owner, discussionId, "What did you find?");
    const discussion = await callTool(owner, turn, "reply", {
      body: "Agent investigation notes",
      to: { recordId: task.id, threadId: question.id },
    });
    expect(discussion.conversationId).toBe(discussionId);
    await user.page.getByRole("link", { name: "View full conversation", exact: true }).click();
    expect(new URL(user.page.url()).searchParams.get("conversationId")).toBe(discussionId);
    await visit(user, discussionId, "/messages", { messageId: question.id });
    const notes = user.page
      .getByRole("complementary", { name: "Thread" })
      .getByRole("article")
      .filter({ hasText: "Agent investigation notes" });
    await expect(notes.getByText(agent.name, { exact: true })).toBeVisible();
  });
});

test("the owner answers an agent's question from another window; members see only the reply", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner, [actors.member.email]);
  await addAgent(owner, channel.id, agent.id);
  const root = await ownerMessage(owner, channel.id, "Which color should the launch use?");
  const reply = await callTool(owner, await startTurn(owner, agent, channel.id, root), "reply", {
    body: "I need one detail first.",
    ask: { question: "Blue or green?", options: [{ label: "Blue" }, { label: "Green" }] },
  });
  expect(reply.questionId).not.toBeNull();

  const thread = await client(owner);
  await visit(thread, channel.id, "/messages", { messageId: reply.messageId });
  const pane = thread.page.getByRole("complementary", { name: "Thread" });
  await thread.page.locator("[data-workspace-attention-dock]").click();
  const card = thread.page.getByRole("region", { name: "The agent has a question" });
  await expect(card.getByText("Blue or green?")).toBeVisible();
  await expect(
    thread.page.getByRole("img", { name: "Agent needs you", exact: true }).first(),
  ).toBeVisible();
  const member = await client(actors.member);
  await visit(member, channel.id, "/messages", { messageId: reply.messageId });
  const memberPane = member.page.getByRole("complementary", { name: "Thread" });
  await expect(memberPane.getByText("I need one detail first.")).toBeVisible();
  await expect(memberPane.getByText("Blue or green?")).toHaveCount(0);
  await expect(member.page.getByRole("img", { name: "Agent needs you", exact: true })).toHaveCount(
    0,
  );
  await expect(
    member.page
      .getByRole("navigation", { name: "Apps" })
      .getByRole("link", { name: "Agents", exact: true }),
  ).toBeVisible();

  const inbox = await client(owner);
  await visit(inbox, undefined, "/agents");
  await expect(
    inbox.page
      .getByRole("region", { name: "Your agents", exact: true })
      .getByRole("img", { name: "Needs you", exact: true }),
  ).toBeVisible();
  await expect(inbox.page.getByRole("link", { name: "Agents, needs you" })).toBeVisible();
  await inbox.page
    .getByRole("list", { name: "Questions", exact: true })
    .getByRole("button", { name: /Blue or green/ })
    .click();
  const needsYou = inbox.page.getByRole("region", { name: "Decision details", exact: true });
  await expect(needsYou.getByRole("link", { name: `In ${channel.name}` })).toBeVisible();
  await needsYou.getByRole("radio", { name: /Blue/ }).click();
  await needsYou.getByRole("button", { name: "Submit" }).click();
  await expect(inbox.page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
  await expect(inbox.page.getByRole("link", { name: "Agents", exact: true })).toBeVisible();

  await expect(card).toHaveCount(0);
  await expect(pane.getByText(/Answered:/)).toHaveCount(0);

  await expect(memberPane.getByText(/Answered:/)).toHaveCount(0);
});

test("the owner approves an agent's deletion batch and its routine from the Agents app", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  let user = await client(owner);

  await test.step("one typed deletion batch deletes both tasks only after approval", async () => {
    const agent = await createAgent(owner);
    const [channel, created] = await Promise.all([conversation(owner), project(owner)]);
    await addAgent(owner, channel.id, agent.id);
    const root = await ownerMessage(owner, channel.id, "Clean up the launch project");
    const turn = await startTurn(owner, agent, channel.id, root);
    const title = `Old checklist ${crypto.randomUUID()}`;
    const task = await callTool(owner, turn, "create_task", {
      projectId: created.entityId,
      title,
    });
    const secondTitle = `Old draft ${crypto.randomUUID()}`;
    const second = await callTool(owner, turn, "create_task", {
      projectId: created.entityId,
      title: secondTitle,
    });
    await proposeTool(owner, turn, "delete_records", {
      recordType: "task",
      recordIds: [task.id, second.id],
    });
    const taskIds = async () =>
      (await detail(owner, created.entityId)).tasks.map((entry) => entry.entityId);
    expect(await taskIds()).toContain(task.id);
    expect(await taskIds()).toContain(second.id);

    await visit(user, undefined, "/agents");
    await user.page
      .getByRole("list", { name: "Approvals", exact: true })
      .getByRole("listitem")
      .filter({ has: user.page.getByRole("img", { name: agent.name, exact: true }) })
      .getByRole("button")
      .click();
    const proposal = user.page.getByRole("region", { name: `${agent.name} proposes` });
    await expect(proposal.getByText("Delete 2 tasks", { exact: true })).toBeVisible();
    await expect(
      proposal.getByText("Permanently deletes these tasks and their subtasks."),
    ).toBeVisible();
    await expect(proposal.getByRole("link", { name: title, exact: true })).toBeVisible();
    await expect(proposal.getByRole("link", { name: secondTitle, exact: true })).toBeVisible();
    await proposal.getByRole("button", { name: "Delete all" }).click();
    await expect(user.page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();

    await expect.poll(taskIds).not.toContain(task.id);
    await expect.poll(taskIds).not.toContain(second.id);
  });

  await test.step("an agent's routine is approved in settings and its work is reviewed", async () => {
    user = await client(owner);
    const agent = await createAgent(owner);
    const dm = await post<{ id: string }>(owner, "messaging/conversations", {
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const source = await ownerMessage(owner, dm.id, "Send me a summary every weekday morning");
    const turn = await claimTurn(owner, agent, {
      id: source.id,
      conversationId: dm.id,
      threadId: null,
    });
    const name = `Morning summary ${crypto.randomUUID()}`;
    await callTool(owner, turn, "create_routine", {
      name,
      prompt: "Summarize yesterday's open threads.",
      cron: "0 9 * * 1-5",
      timezone: "UTC",
    });
    await finishTurn(owner, turn, { status: "completed", outcome: "silent" });

    await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
    const settings = user.page.getByRole("region", { name: "Agent settings", exact: true });
    await settings.getByRole("link", { name: "Routines", exact: true }).click();
    const routines = settings.getByRole("list", { name: "Routines", exact: true });
    await expect(
      routines.getByText("Approval required before this routine can run", { exact: true }),
    ).toBeVisible();
    await routines.getByRole("button", { name: `Approve ${name}`, exact: true }).click();
    await expect(
      routines.getByText("Approval required before this routine can run", { exact: true }),
    ).toHaveCount(0);
    await expect(user.page.getByText(`${name} approved.`)).toBeVisible();

    await user.page.getByRole("radio", { name: "Work", exact: true }).click();
    const work = user.page.getByRole("list", { name: "Work history", exact: true });
    await expect(work.getByText("Checked · nothing to report", { exact: true })).toBeVisible();
  });
});
