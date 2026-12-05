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

  await test.step("an undelivered native answer stays visible after the agent stops waiting", async () => {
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
    const card = user.page.getByRole("region", { name: "Allow reading files?", exact: true });
    await card.getByRole("button", { name: "Allow once", exact: true }).click();
    await expect(user.page.getByText("· Answered: Allow once", { exact: true })).toBeVisible();
    const closed = await owner.request.post("/api/v1/agent-work/device/requests/close", {
      headers,
      data: {
        ...device,
        requestId: opened.id,
        status: "orphaned",
      },
    });
    expect(closed.ok(), await closed.text()).toBe(true);
    await expect(
      user.page.getByText(
        "· Your answer arrived after the agent stopped waiting · Answered: Allow once",
        { exact: true },
      ),
    ).toBeVisible();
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
    await visit(user, channel.id);
    const reply = await callTool(owner, turn, "reply", {
      body: "Agent progress report",
      to: { conversationId: channel.id },
    });
    const article = user.page.getByRole("article").filter({ hasText: "Agent progress report" });
    await expect(article.getByText(agent.name, { exact: true })).toBeVisible();
    // The avatar alone marks an agent's message; the "Agent" tag was removed in 04a9203d.
    await expect(article.getByText("Agent", { exact: true })).toHaveCount(0);
    const task = await callTool(owner, turn, "create_task", {
      projectId: created.entityId,
      title: "Agent follow-up",
      sourceMessageId: reply.messageId,
    });
    await visit(user, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
    const activity = user.page.getByRole("region", { name: "Task activity", exact: true });
    await expect(activity.getByText("Agent", { exact: true }).first()).toBeVisible();
    await expect(
      user.page.getByRole("link", {
        name: `Created from a discussion · ${channel.name}`,
        exact: true,
      }),
    ).toBeVisible();
    const discussion = await callTool(owner, turn, "reply", {
      body: "Agent investigation notes",
      to: { recordId: task.id },
    });
    await user.page.getByRole("link", { name: "View full conversation", exact: true }).click();
    const notes = user.page.getByRole("article").filter({ hasText: "Agent investigation notes" });
    await expect(notes.getByText(agent.name, { exact: true })).toBeVisible();
    await expect(notes.getByText("Agent", { exact: true })).toHaveCount(0);
    expect(new URL(user.page.url()).searchParams.get("conversationId")).toBe(
      discussion.conversationId,
    );
  });
});

test("narrow agent questions wrap in their cards and finished work leaves touch actions clear", async ({
  account,
  browser,
  client,
}) => {
  const owner = account;
  // Each step has its own agent and conversation, as its own test had at HEAD.
  const channelWithAgent = async () => {
    const agent = await createAgent(owner);
    const channel = await conversation(owner);
    await addAgent(owner, channel.id, agent.id);
    return { agent, channel };
  };

  await test.step("agent questions wrap in narrow web message cards", async () => {
    const { agent, channel } = await channelWithAgent();
    const root = await ownerMessage(owner, channel.id, "Help choose the launch plan");
    const question =
      "Which launch plan should we use for the customer announcement and the follow-up with project owners?";
    const label = "Send the full launch announcement to all project owners before the release";
    const description = `Include the release reference ${"release".repeat(30)} for their review.`;
    const turn = await startTurn(owner, agent, channel.id, root);
    const reply = await callTool(owner, turn, "reply", {
      body: "I need your choice before I continue.",
      ask: { question, options: [{ label, description }, { label: "Wait for review" }] },
    });
    const user = await client(owner);
    await user.page.setViewportSize({ width: 320, height: 844 });
    await visit(user, channel.id, "/messages", { messageId: reply.messageId });
    const card = user.page.getByRole("region", { name: "The agent has a question", exact: true });
    const prompt = card.getByText(question, { exact: true });
    const option = card.getByText(label, { exact: true });
    const detail = card.getByText(description, { exact: true });
    for (const width of [320, 390]) {
      await user.page.setViewportSize({ width, height: 844 });
      for (const text of [prompt, option, detail]) {
        await expect(text).toBeVisible();
        expect(
          await text.evaluate((element) => {
            const card = element.closest("[data-slot=message-card]")!;
            const bounds = card.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(element);
            return Array.from(range.getClientRects()).every(
              (rect) => rect.left >= bounds.left && rect.right <= bounds.right,
            );
          }),
          `question text wraps inside the ${width}px message card`,
        ).toBe(true);
      }
      expect(
        await card.evaluate((element) => element.scrollWidth <= element.clientWidth),
        `question card has no horizontal overflow at ${width}px`,
      ).toBe(true);
    }
    await card.getByRole("radio", { name: "Wait for review", exact: true }).click();
    await card.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(user.page.getByText("· Answered: Wait for review", { exact: true })).toBeVisible();
  });

  await test.step("completed agent work does not overlap touch message actions", async () => {
    const { agent, channel } = await channelWithAgent();
    const root = await ownerMessage(owner, channel.id, "Prepare the launch summary");
    const turn = await startTurn(owner, agent, channel.id, root);
    const reply = await callTool(owner, turn, "reply", { body: "The launch summary is ready." });
    await finishTurn(owner, turn, { status: "completed", outcome: "replied" });
    const context = await browser.newContext({
      baseURL: process.env.PLAYWRIGHT_BASE_URL,
      storageState: owner.state,
      viewport: { width: 320, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.goto(
        `/messages?workspaceId=${owner.organizationId}&conversationId=${channel.id}&messageId=${reply.messageId}`,
      );
      const row = page.getByRole("article").filter({ hasText: "The launch summary is ready." });
      const status = row.getByRole("button", { name: /Worked for/ });
      const actions = row.getByRole("button", { name: "Open message actions", exact: true });
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(status).toBeVisible();
        await expect(actions).toBeVisible();
        const statusBounds = await status.boundingBox();
        const actionBounds = await actions.boundingBox();
        expect(statusBounds).not.toBeNull();
        expect(actionBounds).not.toBeNull();
        expect(
          statusBounds!.x + statusBounds!.width <= actionBounds!.x ||
            statusBounds!.y >= actionBounds!.y + actionBounds!.height,
          `work status does not overlap the message menu at ${width}px`,
        ).toBe(true);
      }
      await actions.tap();
      await expect(page.getByRole("dialog")).toBeVisible();
    } finally {
      await context.close();
    }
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
  const card = pane.getByRole("region", { name: "The agent has a question" });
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

  await expect(pane.getByText("Answered: Blue")).toBeVisible();
  await expect(card).toHaveCount(0);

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
    await expect(routines.getByText("Needs your approval", { exact: true })).toBeVisible();
    await routines.getByRole("button", { name: `Approve ${name}`, exact: true }).click();
    await expect(routines.getByText("Needs your approval", { exact: true })).toHaveCount(0);
    await expect(user.page.getByText(`${name} approved.`)).toBeVisible();

    await user.page.getByRole("radio", { name: "Work", exact: true }).click();
    const work = user.page.getByRole("list", { name: "Work history", exact: true });
    await expect(work.getByText("Checked · nothing to report", { exact: true })).toBeVisible();
  });
});
