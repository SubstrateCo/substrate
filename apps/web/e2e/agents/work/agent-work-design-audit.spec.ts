import {
  addAgent,
  agentMention,
  callTool,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { seedAgentWork } from "../../test-support/agents/database";
import { post, test, visit, type Actor } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("work shows results, idle, running, waiting and needs you", async ({ account, client }) => {
  const agent = await createAgent(account, "Atlas");
  const channel = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "channel",
    name: "Launch planning",
    private: true,
    emails: [],
  });
  await addAgent(account, channel.id, agent.id);
  for (const work of [
    {
      subject: "Summarize the customer interviews and highlight the three biggest launch risks",
      reply: "The main risks are onboarding friction, unclear pricing, and missing team invites.",
    },
    {
      subject: "Check the release checklist for anything that needs a follow-up",
      reply: null,
    },
    {
      subject: "Draft a customer announcement for the December release",
      reply: "The announcement draft is ready for review in Launch planning.",
    },
  ]) {
    const turn = await startTurn(account, agent, channel.id, undefined, work.subject);
    if (work.reply) await callTool(account, turn, "reply", { body: work.reply });
    await finishTurn(account, turn, {
      status: "completed",
      outcome: work.reply ? "replied" : "silent",
    });
  }
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  await expect(page.getByText("No active work", { exact: true })).toBeVisible();
  const history = page.getByRole("list", { name: "Work history", exact: true });
  await expect(history.getByRole("button")).toHaveCount(3);
  await expect(history.getByRole("link", { name: "Posted a message", exact: true })).toHaveCount(2);
  const recentToggle = page.getByRole("button", { name: "Recent activity 3", exact: true });
  await expect(recentToggle).toHaveAttribute("aria-expanded", "true");
  await recentToggle.click();
  await expect(history).not.toBeVisible();
  await expect(recentToggle).toHaveAttribute("aria-expanded", "false");
  await recentToggle.press("Enter");
  await expect(history).toBeVisible();
  const listBounds = await history.boundingBox();
  await history.getByRole("button", { name: /Draft a customer announcement/ }).click();
  const details = page.getByRole("region", { name: "Work details", exact: true });
  await expect(details.getByRole("link", { name: /Published reply/ })).toBeVisible();
  expect(await history.boundingBox(), "opening details does not resize the work list").toEqual(
    listBounds,
  );
  await details.getByRole("button", { name: "Close work details", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Work details", exact: true })).toHaveCount(0);
  await expect(
    history.getByRole("button", { name: /Draft a customer announcement/ }),
  ).toBeFocused();
  await history.getByRole("link", { name: "Posted a message", exact: true }).first().click();
  await expect(
    page.getByRole("article").filter({
      hasText: "The announcement draft is ready for review in Launch planning.",
    }),
  ).toBeVisible();

  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Prepare a launch readiness brief for the team",
  });
  const running = await startTurn(
    account,
    agent,
    channel.id,
    source,
    "Review the rollout plan and prepare a launch readiness brief",
  );
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    threadId: source.id,
    body: `${await agentMention(account, channel.id, agent.id)} Include a short checklist for support`,
  });
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  await expect(page.getByRole("list", { name: "Running work", exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Waiting work", exact: true })).toBeVisible();
  await expect(history.getByRole("button")).toHaveCount(3);
  await page.getByRole("button", { name: "Waiting 1", exact: true }).click();
  await recentToggle.click();
  await expect(page.getByRole("list", { name: "Waiting work", exact: true })).not.toBeVisible();
  await expect(history).not.toBeVisible();
  await expect(
    page.getByRole("list", { name: "Running work", exact: true }).getByRole("button", {
      name: "Stop",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Waiting 1", exact: true }).click();
  await recentToggle.click();
  await page
    .getByRole("list", { name: "Waiting work", exact: true })
    .getByRole("button", { name: "Remove from queue", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "Work details", exact: true })).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "Remove this work from the queue?", exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page
    .getByRole("list", { name: "Running work", exact: true })
    .getByRole("button", { name: /Review the rollout plan/ })
    .click();
  await expect(details.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await callTool(account, running, "reply", {
    body: "The brief is drafted. I need your decision on the rollout before I finish.",
    ask: {
      question: "Should we launch to all customers or start with a pilot group?",
      options: [
        { label: "Pilot group", description: "Start with ten customers and review feedback." },
        { label: "All customers", description: "Release to everyone on the launch date." },
      ],
    },
  });
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const needsYou = page.getByRole("list", { name: "Needs you work", exact: true });
  await expect(needsYou).toBeVisible();
  await needsYou.getByRole("button", { name: /Review the rollout plan/ }).click();
  await expect(
    details.getByText("Should we launch to all customers or start with a pilot group?", {
      exact: true,
    }),
  ).toBeVisible();
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(details.getByRole("radio", { name: /Pilot group/ })).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "work details fit a narrow desktop window",
  ).toBe(true);
  await details.getByRole("radio", { name: /Pilot group/ }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await finishTurn(account, running, { status: "completed", outcome: "replied" });
  await expect(needsYou).toHaveCount(0);
  await details.getByRole("button", { name: "Close work details", exact: true }).click();
  await expect(history.getByRole("button", { name: /Review the rollout plan/ })).toBeVisible();
});

/**
 * Three history pages (30, 30 and 1 finished turns) beside one question, one running turn and two
 * waiting batches from two sources.
 */
async function largeHistory(account: Actor) {
  const agent = await createAgent(account, "Atlas");
  const channels = await Promise.all(
    ["Launch planning", "Engineering"].map((name) =>
      post<{ id: string }>(account, "messaging/conversations", {
        kind: "channel",
        name,
        private: true,
        emails: [],
      }),
    ),
  );
  await Promise.all(channels.map((channel) => addAgent(account, channel.id, agent.id)));
  const [launch, engineering] = [channels[0]!, channels[1]!];
  const oldest = "Summarize customer interviews and highlight the main risks";
  const middle = "Review the onboarding checklist for missing follow-ups";
  const newest = "Draft the release announcement for project owners";
  const finished = [];
  for (const subject of [oldest, middle, newest]) {
    const turn = await startTurn(account, agent, launch.id, undefined, subject);
    if (subject !== oldest)
      await callTool(account, turn, "reply", {
        body: "Review complete. Findings and next steps are ready for the team.",
      });
    await finishTurn(account, turn, {
      status: "completed",
      outcome: subject === oldest ? "silent" : "replied",
    });
    finished.push(turn);
  }
  await Promise.all([
    // Each copy sits just before its original, so the pages hold 30, 30 and 1 finished turns:
    // the newest turn and its copies, the middle turn and its copies, then the oldest turn.
    seedAgentWork({
      clone: [
        { turnId: finished[2]!.context.turnId, count: 29 },
        { turnId: finished[1]!.context.turnId, count: 29 },
      ],
    }),
    (async () => {
      const decision = await startTurn(
        account,
        agent,
        launch.id,
        undefined,
        "Choose the audience for the next customer rollout",
      );
      await callTool(account, decision, "reply", {
        body: "The rollout plan is ready. Please confirm the audience.",
        ask: {
          question: "Should we expand the pilot or release to all customers?",
          options: [{ label: "Expand the pilot" }, { label: "All customers" }],
        },
      });
      await finishTurn(account, decision, { status: "completed", outcome: "asked" });
      const subject = "Prepare the customer launch readiness brief";
      const root = await post<{ id: string }>(account, "messaging/messages", {
        conversationId: launch.id,
        body: subject,
      });
      await startTurn(account, agent, launch.id, root, subject);
      await post(account, "messaging/messages", {
        conversationId: launch.id,
        threadId: root.id,
        body: `${await agentMention(account, launch.id, agent.id)} Include a support checklist`,
      });
      // A second source in another channel queues a second waiting batch.
      const blockers = await post<{ id: string }>(account, "messaging/messages", {
        conversationId: engineering.id,
        body: "Review engineering handoff notes and unresolved release risks",
      });
      const mention = await agentMention(account, engineering.id, agent.id);
      for (const body of [
        "Review engineering handoff notes and unresolved release risks",
        "Summarize the remaining blockers for the release owners",
      ])
        await post(account, "messaging/messages", {
          conversationId: engineering.id,
          threadId: blockers.id,
          body: `${mention} ${body}`,
        });
    })(),
  ]);
  return { agent, oldest, middle, newest };
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`work history on ${device} pages older work while current work stays`, async ({
    account,
    client,
  }) => {
    const { agent, oldest, middle, newest } = await largeHistory(account);
    const user = await client(account);
    const { page } = user;
    const work = page.getByRole("region", { name: "Agent work", exact: true });
    const history = work.getByRole("list", { name: "Work history", exact: true });
    const running = work.getByRole("list", { name: "Running work", exact: true });
    const waiting = work.getByRole("list", { name: "Waiting work", exact: true });
    const pager = work.getByRole("navigation", { name: "Work history pagination", exact: true });
    const details = work.getByRole("region", { name: "Work details", exact: true });
    const currentWorkStays = async () => {
      await expect(work.getByRole("list", { name: "Needs you work", exact: true })).toBeVisible();
      await expect(running.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
      await expect(
        waiting.getByRole("button", { name: "Remove from queue", exact: true }),
      ).toHaveCount(2);
    };
    const fitsWidth = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    {
      await test.step(`${device}: current work, three history pages, details and collapse`, async () => {
        await page.setViewportSize(viewport);
        await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
        await expect(history.getByRole("listitem")).toHaveCount(30);
        await currentWorkStays();
        for (const name of ["Needs you 1", "In progress 1", "Waiting 2"]) {
          const section = work.getByRole("button", { name, exact: true });
          await expect(section).toHaveAttribute("aria-expanded", "true");
          await section.click();
          await expect(section).toHaveAttribute("aria-expanded", "false");
        }
        await expect(
          work.getByRole("list", { name: "Needs you work", exact: true }),
        ).not.toBeVisible();
        await expect(running).not.toBeVisible();
        await expect(waiting).not.toBeVisible();
        await expect(history).toBeVisible();
        for (const name of ["Needs you 1", "In progress 1", "Waiting 2"]) {
          const section = work.getByRole("button", { name, exact: true });
          await section.click();
          await expect(section).toHaveAttribute("aria-expanded", "true");
        }
        await pager.scrollIntoViewIfNeeded();
        await expect(pager.getByText("Page 1", { exact: true })).toBeVisible();
        await expect(
          pager.getByRole("button", { name: "Previous page", exact: true }),
        ).toBeDisabled();

        await pager.getByRole("button", { name: "Next page", exact: true }).click();
        await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
        await expect(history.getByRole("listitem")).toHaveCount(30);
        await expect(history.getByRole("button").first()).toHaveAccessibleName(middle);
        await expect(history.getByRole("button", { name: newest, exact: true })).toHaveCount(0);
        await expect(history.getByRole("button", { name: oldest, exact: true })).toHaveCount(0);
        await currentWorkStays();
        await history.getByRole("button").first().click();
        await expect(details.getByRole("heading", { name: middle, exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Close work details", exact: true }).click();

        await pager.getByRole("button", { name: "Next page", exact: true }).click();
        await expect(pager.getByText("Page 3", { exact: true })).toBeVisible();
        await expect(history.getByRole("listitem")).toHaveCount(1);
        await expect(history.getByRole("button", { name: oldest, exact: true })).toBeVisible();
        await expect(pager.getByRole("button", { name: "Next page", exact: true })).toBeDisabled();
        await currentWorkStays();

        await pager.getByRole("button", { name: "Previous page", exact: true }).click();
        await expect(history.getByRole("listitem")).toHaveCount(30);
        await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
        expect(await fitsWidth(), `${device} work history has no horizontal overflow`).toBe(true);
        const recentToggle = work.getByRole("button", { name: "Recent activity 30", exact: true });
        await recentToggle.click();
        await expect(history).not.toBeVisible();
        await expect(pager).not.toBeVisible();
        await expect(recentToggle).toHaveAttribute("aria-expanded", "false");
        await recentToggle.press("Enter");
        await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
      });
    }
  });
}
