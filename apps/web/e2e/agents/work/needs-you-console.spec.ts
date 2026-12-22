import { callTool, claimTurn, createAgent, finishTurn } from "../../test-support/agents/agent-work";
import { post, test, visit, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

async function work(owner: Actor, name: string, body: string) {
  const agent = await createAgent(owner, name);
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: dm.id,
    body,
  });
  const turn = await claimTurn(owner, agent, { ...source, conversationId: dm.id, threadId: null });
  return { agent, dm, source, turn };
}

test("Needs you groups cross-agent decisions, preserves selection, and resolves each without opening work", async ({
  account,
  client,
}) => {
  const chief = await work(account, "ChiefBot", "Prepare the launch announcement");
  await callTool(account, chief.turn, "reply", {
    body: "One decision before I prepare the announcement.",
    ask: {
      question: "Who should receive the launch update?",
      options: [{ label: "Everyone" }, { label: "Project owners" }],
    },
  });
  await finishTurn(account, chief.turn, { status: "completed", outcome: "asked" });
  const reviewer = await work(account, "File reviewer", "Review the launch notes");
  await callTool(account, reviewer.turn, "reply", {
    body: "Which notes should I check first?",
    ask: {
      question: "Which folder should I review?",
      options: [{ label: "Launch notes" }, { label: "Customer feedback" }],
    },
  });
  const permission = await account.request.post("/api/v1/agent-work/device/requests", {
    headers: { "x-substrate-installation": reviewer.agent.installationId },
    data: {
      organizationId: account.organizationId,
      installationId: reviewer.agent.installationId,
      turnId: reviewer.turn.context.turnId,
      epoch: 1,
      kind: "permission",
      mode: "blocking",
      nativeRequestId: "read-launch-notes",
      anchorMessageId: reviewer.source.id,
      conversationId: reviewer.dm.id,
      payload: {
        type: "approval",
        title: "Allow reading launch notes?",
        detail: "Read the launch notes folder to check the release risks.",
        options: [
          { id: "once", label: "Allow once", style: "approve" },
          { id: "deny", label: "Deny", style: "deny" },
        ],
      },
    },
  });
  expect(permission.ok(), await permission.text()).toBe(true);
  const ops = await work(account, "Operations", "Update the release checklist");
  await finishTurn(account, ops.turn, {
    status: "needs_attention",
    attentionReason: "unfinished_tool",
    error: "The desktop stopped during a tool call.",
  });

  const user = await client(account);
  await visit(user, undefined, "/agents");
  const inbox = user.page.getByRole("region", { name: "Needs you inbox", exact: true });
  const questions = inbox.getByRole("list", { name: "Questions", exact: true });
  const approvals = inbox.getByRole("list", { name: "Approvals", exact: true });
  const recovery = inbox.getByRole("list", { name: "Recovery", exact: true });
  await expect(questions.getByRole("button")).toHaveCount(2);
  await expect(questions.getByRole("img", { name: "ChiefBot", exact: true })).toBeVisible();
  await expect(questions.getByRole("img", { name: "File reviewer", exact: true })).toBeVisible();
  await expect(approvals.getByRole("button")).toHaveCount(1);
  await expect(recovery.getByRole("button")).toHaveCount(1);
  await expect(inbox.getByRole("radio")).toHaveCount(0);
  await captureScreenshot(user.page, "needs-you-inbox");

  await questions.getByRole("button", { name: /Who should receive the launch update/ }).click();
  const details = inbox.getByRole("region", { name: "Decision details", exact: true });
  await expect(details.getByRole("img", { name: "ChiefBot", exact: true })).toBeVisible();
  // A direct message is named by its kind: its own name is the agent's, shown beside it.
  await expect(details.getByRole("link", { name: "Direct message", exact: true })).toBeVisible();
  await expect(details.getByRole("link", { name: "In ChiefBot" })).toHaveCount(0);
  expect(new URL(user.page.url()).searchParams.get("attentionId")).toMatch(/^request:/);
  await user.page.reload();
  await expect(
    details.getByRole("heading", { name: "Who should receive the launch update?", exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "needs-you-question");
  await details.getByRole("radio", { name: "Project owners", exact: true }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(questions.getByRole("button")).toHaveCount(1);
  await expect(
    inbox.getByRole("heading", { name: "This item no longer needs you", exact: true }),
  ).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Allow once", exact: true })).toHaveCount(0);
  await inbox.getByRole("button", { name: "Back to inbox", exact: true }).click();

  await inbox.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Agent", exact: true }).click();
  await user.page.getByRole("option", { name: "File reviewer", exact: true }).click();
  await expect(questions.getByRole("button")).toHaveCount(1);
  await expect(recovery).toHaveCount(0);
  await inbox.getByRole("button", { name: "Remove Agent filter", exact: true }).click();

  await approvals.getByRole("button", { name: /Allow reading launch notes/ }).click();
  await expect(
    details.getByText("Read the launch notes folder to check the release risks.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "needs-you-approval");
  await details.getByRole("button", { name: "Allow once", exact: true }).click();
  await expect(approvals).toHaveCount(0);
  await inbox.getByRole("button", { name: "Back to inbox", exact: true }).click();

  await recovery.getByRole("button", { name: /Review an interrupted change/ }).click();
  await expect(details.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await captureScreenshot(user.page, "needs-you-recovery");
  await details.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(recovery).toHaveCount(0);
  await inbox.getByRole("button", { name: "Back to inbox", exact: true }).click();

  await user.page.setViewportSize({ width: 390, height: 844 });
  await questions.getByRole("button", { name: /Which folder should I review/ }).click();
  await expect(details.getByRole("radio", { name: "Launch notes", exact: true })).toBeVisible();
  await expect(questions).not.toBeVisible();
  expect(
    await user.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await captureScreenshot(user.page, "needs-you-mobile");
  await details.getByRole("button", { name: "Back to inbox", exact: true }).click();
  await expect(questions).toBeVisible();
  await questions.getByRole("button").click();
  await details.getByRole("radio", { name: "Launch notes", exact: true }).click();
  await details.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(
    inbox.getByRole("heading", { name: "Nothing needs you", exact: true }),
  ).toBeVisible();
});

test("reviewing another agent's decision in Needs you preserves the message draft", async ({
  account,
  client,
}) => {
  const chief = await work(account, "ChiefBot", "Prepare the launch announcement");
  await callTool(account, chief.turn, "reply", {
    body: "One decision before I continue.",
    ask: { question: "Send the announcement?", options: [{ label: "Yes" }, { label: "Not yet" }] },
  });
  await finishTurn(account, chief.turn, { status: "completed", outcome: "asked" });
  const writer = await work(account, "Writer", "Draft the launch note");
  await finishTurn(account, writer.turn, { status: "completed" });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: writer.agent.id });
  const editor = user.page.getByRole("textbox", {
    name: "Start a new topic with Writer",
    exact: true,
  });
  const draft = "Keep this draft while I review the announcement.";
  await editor.fill(draft);
  await user.page
    .getByRole("navigation", { name: "Agent views", exact: true })
    .getByRole("link", { name: /^Needs you/ })
    .click();
  const inbox = user.page.getByRole("region", { name: "Needs you inbox", exact: true });
  await inbox.getByRole("button", { name: /Send the announcement/ }).click();
  await inbox.getByRole("radio", { name: "Yes", exact: true }).check();
  await inbox.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(
    inbox.getByRole("heading", { name: "Nothing needs you", exact: true }),
  ).toBeVisible();
  await user.page
    .getByRole("region", { name: "Your agents", exact: true })
    .getByRole("link", { name: "Writer", exact: true })
    .click();
  await expect(editor).toHaveText(draft);
});
