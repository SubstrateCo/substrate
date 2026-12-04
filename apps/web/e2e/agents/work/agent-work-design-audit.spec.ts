import {
  addAgent,
  agentMention,
  callTool,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Page } from "@playwright/test";

async function captureWork(page: Page, name: string) {
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    await captureScreenshot(page, `agent-work-redesign-${name}-${theme}`, { fullPage: false });
  }
}

test("work design audit: first task empty state", async ({ account, client }) => {
  const agent = await createAgent(account, "Atlas");
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  await expect(
    user.page.getByRole("heading", { name: "Ready for the first task", exact: true }),
  ).toBeVisible();
  await captureWork(user.page, "empty");
  await user.page.getByRole("button", { name: "Message Atlas", exact: true }).last().click();
  await expect(user.page.getByRole("radio", { name: "Messages", exact: true })).toBeChecked();
});

test("work design audit: results, idle, running, waiting and needs you", async ({
  account,
  client,
}) => {
  test.setTimeout(90_000);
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
  await captureWork(page, "idle-with-results");
  const listBounds = await history.boundingBox();
  await history.getByRole("button", { name: /Draft a customer announcement/ }).click();
  const details = page.getByRole("region", { name: "Work details", exact: true });
  await expect(details.getByRole("link", { name: /Published reply/ })).toBeVisible();
  expect(await history.boundingBox(), "opening details does not resize the work list").toEqual(
    listBounds,
  );
  await captureWork(page, "result-details");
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
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });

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
  await captureWork(page, "running-and-waiting");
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
  await captureWork(page, "collapsed-sections");
  await page.getByRole("button", { name: "Waiting 1", exact: true }).click();
  await recentToggle.click();
  await page
    .getByRole("list", { name: "Waiting work", exact: true })
    .getByRole("button", { name: "Remove from queue", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "Work details", exact: true })).toHaveCount(0);
  await captureWork(page, "queue-removal");
  await page
    .getByRole("dialog", { name: "Remove this work from the queue?", exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page
    .getByRole("list", { name: "Running work", exact: true })
    .getByRole("button", { name: /Review the rollout plan/ })
    .click();
  await expect(details.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await captureWork(page, "running-details");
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
  await captureWork(page, "needs-you");
  await needsYou.getByRole("button", { name: /Review the rollout plan/ }).click();
  await expect(
    details.getByText("Should we launch to all customers or start with a pilot group?", {
      exact: true,
    }),
  ).toBeVisible();
  await captureWork(page, "decision-details");
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(details.getByRole("radio", { name: /Pilot group/ })).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "work details fit a narrow desktop window",
  ).toBe(true);
  await captureWork(page, "narrow-decision");
  await details.getByRole("radio", { name: /Pilot group/ }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await finishTurn(account, running, { status: "completed", outcome: "replied" });
  await expect(needsYou).toHaveCount(0);
  await details.getByRole("button", { name: "Close work details", exact: true }).click();
  await expect(history.getByRole("button", { name: /Review the rollout plan/ })).toBeVisible();
});

test("work design audit: large history on desktop and mobile", async ({ account, client }) => {
  test.setTimeout(180_000);
  const agent = await createAgent(account, "Atlas");
  const channels = [];
  for (const name of ["Launch planning", "Customer research", "Engineering"]) {
    const channel = await post<{ id: string }>(account, "messaging/conversations", {
      kind: "channel",
      name,
      private: true,
      emails: [],
    });
    await addAgent(account, channel.id, agent.id);
    channels.push(channel);
  }
  const subjects = [
    "Draft the release announcement for project owners",
    "Summarize customer interviews and highlight the main risks",
    "Review the onboarding checklist for missing follow-ups",
    "Prepare a weekly progress report for the launch team",
    "Check open support issues before the next rollout",
    "Compare pilot feedback with the release acceptance criteria",
    "List overdue decisions and identify the next action for each owner",
    "Review the pricing FAQ and flag questions that need an answer",
    "Summarize the latest engineering handoff",
    "Prepare talking points for the customer success team",
    "Check the release checklist for anything that needs a follow-up",
    "Review the rollout plan and draft a launch readiness brief",
    "Collect product feedback for the next planning meeting",
    "Draft follow-up messages for the pilot customers",
    "Review outstanding launch risks and update the team",
  ];
  const completedSubjects: string[] = [];
  for (let index = 0; index < 75; index++) {
    const subject = `${subjects[index % subjects.length]} · Review ${Math.floor(index / subjects.length) + 1}`;
    completedSubjects.push(subject);
    const channel = channels[index % channels.length]!;
    const turn = await startTurn(account, agent, channel.id, undefined, subject);
    if (index % 3 !== 0)
      await callTool(account, turn, "reply", {
        body: `Review complete: ${subjects[index % subjects.length]}. Findings and next steps are ready for the team.`,
      });
    await finishTurn(account, turn, {
      status: "completed",
      outcome: index % 3 === 0 ? "silent" : "replied",
    });
  }
  const decision = await startTurn(
    account,
    agent,
    channels[0]!.id,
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
  for (const [index, subject] of [
    "Prepare the customer launch readiness brief",
    "Review engineering handoff notes and unresolved release risks",
  ].entries()) {
    const channel = channels[index + 1]!;
    const root = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: channel.id,
      body: subject,
    });
    if (index === 0) await startTurn(account, agent, channel.id, root, subject);
    else
      await post(account, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: `${await agentMention(account, channel.id, agent.id)} ${subject}`,
      });
    await post(account, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body: `${await agentMention(account, channel.id, agent.id)} ${
        index === 0
          ? "Include a support checklist and suggested next steps for each team"
          : "Summarize the remaining blockers for the release owners"
      }`,
    });
  }
  const user = await client(account);
  const { page } = user;
  const work = page.getByRole("region", { name: "Agent work", exact: true });
  const history = work.getByRole("list", { name: "Work history", exact: true });
  const running = work.getByRole("list", { name: "Running work", exact: true });
  const waiting = work.getByRole("list", { name: "Waiting work", exact: true });
  const pager = work.getByRole("navigation", { name: "Work history pagination", exact: true });
  const details = work.getByRole("region", { name: "Work details", exact: true });
  for (const [device, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["mobile", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(viewport);
    await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
    await expect(history.getByRole("listitem")).toHaveCount(30);
    await expect(running.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
    await expect(
      waiting.getByRole("button", { name: "Remove from queue", exact: true }),
    ).toHaveCount(2);
    await work.getByRole("heading", { name: "Work", exact: true }).scrollIntoViewIfNeeded();
    await captureWork(page, `large-history-${device}-top`);
    for (const name of ["Needs you 1", "In progress 1", "Waiting 2"])
      await work.getByRole("button", { name, exact: true }).click();
    await work.getByRole("heading", { name: "Work", exact: true }).scrollIntoViewIfNeeded();
    await captureWork(page, `large-history-${device}-focused-history`);
    for (const name of ["Needs you 1", "In progress 1", "Waiting 2"])
      await work.getByRole("button", { name, exact: true }).click();
    await history.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await captureWork(page, `large-history-${device}-recent`);
    await pager.scrollIntoViewIfNeeded();
    await expect(pager.getByText("Page 1", { exact: true })).toBeVisible();
    await expect(pager.getByRole("button", { name: "Previous page", exact: true })).toBeDisabled();
    await captureWork(page, `large-history-${device}-pagination`);
    await pager.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(30);
    await expect(
      history.getByRole("button", { name: completedSubjects[44], exact: true }),
    ).toBeVisible();
    await expect(
      history.getByRole("button", { name: completedSubjects[74], exact: true }),
    ).toHaveCount(0);
    await expect(running.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
    await expect(
      waiting.getByRole("button", { name: "Remove from queue", exact: true }),
    ).toHaveCount(2);
    await history.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await captureWork(page, `large-history-${device}-older`);
    await history.getByRole("button").first().click();
    await expect(
      details.getByRole("heading", { name: completedSubjects[44], exact: true }),
    ).toBeVisible();
    await captureWork(page, `large-history-${device}-details`);
    await details.getByRole("button", { name: "Close work details", exact: true }).click();
    await pager.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(pager.getByText("Page 3", { exact: true })).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(15);
    await expect(pager.getByRole("button", { name: "Next page", exact: true })).toBeDisabled();
    await captureWork(page, `large-history-${device}-last-page`);
    await pager.getByRole("button", { name: "Previous page", exact: true }).click();
    await expect(history.getByRole("listitem")).toHaveCount(30);
    await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${device} work history has no horizontal overflow`,
    ).toBe(true);
    await work.getByRole("button", { name: "Recent activity 30", exact: true }).click();
    await expect(history).not.toBeVisible();
    await expect(pager).not.toBeVisible();
    await expect(
      work.getByRole("button", { name: "Recent activity 30", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await work.getByRole("button", { name: "Recent activity 30", exact: true }).press("Enter");
    await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
  }
});
