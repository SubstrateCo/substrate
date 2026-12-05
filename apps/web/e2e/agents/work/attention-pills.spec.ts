import { callTool, claimTurn, createAgent, finishTurn } from "../../test-support/agents/agent-work";
import { post, test, visit, type Actor } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

async function question(owner: Actor, name: string, prompt: string, withApproval = false) {
  const agent = await createAgent(owner, name);
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: dm.id,
    body: "Help prepare the launch.",
  });
  const turn = await claimTurn(owner, agent, { ...source, conversationId: dm.id, threadId: null });
  await callTool(owner, turn, "reply", {
    body: "One decision before I continue.",
    ask: { question: prompt, options: [{ label: "Yes" }, { label: "Not yet" }] },
  });
  if (withApproval) {
    const response = await owner.request.post("/api/v1/agent-work/device/requests", {
      headers: { "x-substrate-installation": agent.installationId },
      data: {
        organizationId: owner.organizationId,
        installationId: agent.installationId,
        turnId: turn.context.turnId,
        epoch: 1,
        kind: "permission",
        mode: "blocking",
        nativeRequestId: "launch-notes",
        anchorMessageId: source.id,
        conversationId: dm.id,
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
    expect(response.ok(), await response.text()).toBe(true);
  } else await finishTurn(owner, turn, { status: "completed", outcome: "asked" });
  return { agent, dm };
}

async function recovery(owner: Actor, name: string, body: string) {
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
  await finishTurn(owner, turn, {
    status: "needs_attention",
    attentionReason: "unfinished_tool",
    error: "The desktop stopped during a tool call.",
  });
  return { agent, turn };
}

/** Pushes the agent's question off screen. The order of these messages does not matter. */
async function background(owner: Actor, conversationId: string, count: number) {
  await Promise.all(
    Array.from({ length: count }, (_, i) =>
      post(owner, "messaging/messages", {
        conversationId,
        body: `Launch context ${i + 1}: Keep the announcement clear, check the release notes, and wait for my decision before publishing.`,
      }),
    ),
  );
}

for (const layout of [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile-web", viewport: { width: 390, height: 844 } },
]) {
  test.describe(layout.name, () => {
    test.use({
      viewport: layout.viewport,
      hasTouch: layout.name === "mobile-web",
      isMobile: layout.name === "mobile-web",
    });

    test("agent notices reserve space between messages and the editor", async ({
      account,
      client,
    }) => {
      const [jarvis] = await Promise.all([
        question(account, "Jarvis", "Should I send the launch announcement?"),
        question(account, "Nova", "Should I review the launch notes?"),
        question(account, "Atlas", "Should I update the release checklist?"),
      ]);
      const user = await client(account);
      await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
      const notice = user.page.getByRole("status", { name: "Agent status", exact: true }).last();
      const stack = notice.getByRole("button", { name: "2 agents need you", exact: true });
      const editor = user.page.getByRole("textbox", { name: "Message Jarvis", exact: true });
      await expect(stack).toBeVisible();
      const checkLayout = async () => {
        const statusBox = await notice.boundingBox();
        const logBox = await user.page.getByRole("log").last().boundingBox();
        const editorBox = await editor.boundingBox();
        expect(statusBox!.height, "notices have their own layout space").toBeGreaterThan(0);
        expect(
          logBox!.y + logBox!.height,
          "notices do not cover messages or decisions",
        ).toBeLessThanOrEqual(statusBox!.y);
        expect(
          statusBox!.y + statusBox!.height,
          "notices stay above the editor",
        ).toBeLessThanOrEqual(editorBox!.y);
        expect(statusBox!.x + statusBox!.width).toBeLessThanOrEqual(layout.viewport.width);
      };
      await checkLayout();
      await editor.focus();
      await stack.click();
      await expect(notice.getByRole("group", { name: "Agents needing you" })).toBeVisible();
      await checkLayout();
      await stack.press("Escape");
      await editor.focus();
      await user.page.mouse.move(0, 0);
      await editor.fill(
        "Please check the launch.\n\nKeep the announcement concise.\n\nWait for my approval.",
      );
      await checkLayout();
      await user.page.getByRole("radio", { name: "Yes", exact: true }).check();
      await user.page.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(user.page.getByText("Answered: Yes", { exact: false })).toBeVisible();
    });
  });
}

for (const layout of [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "narrow", viewport: { width: 390, height: 844 } },
]) {
  test.describe(`Inline decisions ${layout.name}`, () => {
    test.use({ viewport: layout.viewport, reducedMotion: "no-preference" });

    test("review questions and approvals without leaving the editor", async ({
      account,
      client,
    }) => {
      const [jarvis] = await Promise.all([
        question(account, "Jarvis", "Who should receive the launch update?"),
        question(account, "Nova", "Should I review the launch notes?", true),
      ]);
      const user = await client(account);
      await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
      const originalUrl = user.page.url();
      const editor = user.page.getByRole("textbox", { name: "Message Jarvis", exact: true });
      const draft = "Keep the launch update concise. I’m reviewing Nova’s decisions first.";
      await editor.fill(draft);
      const notice = user.page.getByRole("status", { name: "Agent status", exact: true }).last();
      const review = notice.getByRole("button", { name: "Review Nova’s decisions", exact: true });
      const panel = user.page.getByRole("dialog", { name: "Agent decision", exact: true });
      await review.click();
      await expect(panel.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
      await panel
        .getByRole("textbox", { name: "Your own answer", exact: true })
        .pressSequentially("Please check the launch risks before publishing.");
      const bounds = await panel.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(layout.viewport.width);
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(layout.viewport.height);
      await panel.getByRole("button", { name: "Next", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Allow once", exact: true })).toBeVisible();
      await panel.press("Escape");
      await expect(panel).not.toBeVisible();
      await expect(editor).toBeFocused();
      await expect(editor).toHaveText(draft);

      await review.click();
      await panel.getByRole("button", { name: "Next", exact: true }).click();
      await panel.getByRole("button", { name: "Allow once", exact: true }).click();
      await expect(panel.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
      await expect(panel.getByText("1 of 2", { exact: true })).toHaveCount(0);
      await panel.getByRole("radio", { name: "Yes", exact: true }).check();
      await panel.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(
        panel.getByRole("heading", { name: "Nothing left to review", exact: true }),
      ).toBeVisible();
      await panel.getByRole("button", { name: "Done", exact: true }).click();
      await expect(editor).toBeFocused();
      await expect(editor).toHaveText(draft);
      expect(user.page.url()).toBe(originalUrl);
      await expect(review).toHaveCount(0);
    });
  });
}

test("attention pills group agents, expand accessibly, and hide decisions already on screen", async ({
  account,
  client,
}) => {
  const [jarvis] = await Promise.all([
    question(account, "Jarvis", "Should I send the launch announcement?"),
    question(account, "Nova", "Should I review the launch notes?"),
    question(account, "Atlas", "Should I update the release checklist?"),
  ]);
  const user = await client(account);
  const stack = user.page.getByRole("button", { name: "2 agents need you", exact: true });
  const expanded = user.page.getByRole("group", { name: "Agents needing you", exact: true });
  const panel = user.page.getByRole("dialog", { name: "Agent decision", exact: true });
  const answer = async () => {
    await panel.getByRole("radio", { name: "Yes", exact: true }).check();
    await panel.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(panel.getByText("Nothing left to review", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Done", exact: true }).click();
  };

  await test.step("the stack groups other agents and expands accessibly", async () => {
    await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
    await expect(user.page.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
    await expect(stack).toHaveAttribute("aria-expanded", "false");
    await stack.hover();
    await expect(expanded).toBeVisible();
    await expect(expanded.getByText("Nova", { exact: true })).toBeVisible();
    await expect(expanded.getByText("Atlas", { exact: true })).toBeVisible();
    await expect(expanded.getByText("Jarvis", { exact: true })).toHaveCount(0);
    await user.page.mouse.move(0, 0);
    await expect(stack).toHaveAttribute("aria-expanded", "false");
    await stack.focus();
    await expect(stack).toHaveAttribute("aria-expanded", "true");
    await stack.press("Escape");
    await expect(stack).toHaveAttribute("aria-expanded", "false");
    await stack.click();
    await expect(expanded).toBeVisible();
    const originalUrl = user.page.url();
    await expanded.getByRole("button", { name: "Review Nova’s decisions", exact: true }).click();
    await expect(
      panel.getByText("Should I review the launch notes?", { exact: true }),
    ).toBeVisible();
    expect(user.page.url()).toBe(originalUrl);
    await answer();
  });

  await test.step("a decision scrolled off screen joins the stack", async () => {
    await background(account, jarvis.dm.id, 40);
    await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
    await expect(stack).toBeVisible();
    await stack.hover();
    await expanded.getByRole("button", { name: "Review Jarvis’s decisions", exact: true }).click();
    await answer();
    await expect(
      user.page
        .getByRole("status", { name: "Agent status", exact: true })
        .getByText("Atlas", { exact: true }),
    ).toBeVisible();
  });
});

test("a single agent has a direct pill off screen and no pill after its question is answered", async ({
  account,
  client,
}) => {
  const jarvis = await question(account, "Jarvis", "Should I send the announcement?");
  await background(account, jarvis.dm.id, 70);
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
  const notice = user.page.getByRole("status", { name: "Agent status", exact: true }).last();
  await expect(notice.getByText("Needs your answer", { exact: true })).toBeVisible();
  await expect(notice.getByRole("button", { name: /agents need you/ })).toHaveCount(0);
  await notice.getByRole("button", { name: "Review Jarvis’s decisions", exact: true }).click();
  const panel = user.page.getByRole("dialog", { name: "Agent decision", exact: true });
  await expect(panel.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
  await panel.getByRole("radio", { name: "Yes", exact: true }).check();
  await panel.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(panel.getByText("Nothing left to review", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(
    user.page.getByRole("button", { name: "Review Jarvis’s decisions", exact: true }),
  ).toHaveCount(0);
});

test("recovery shows no redundant pill on screen and is reviewed inline or in the Needs you inbox", async ({
  account,
  client,
}) => {
  const visible = await recovery(account, "Mercury", "Review the launch checklist.");
  const user = await client(account);
  const notice = user.page.getByRole("status", { name: "Agent status", exact: true });

  await test.step("visible recovery controls do not produce a redundant attention pill", async () => {
    // This agent is the only one that needs the owner.
    await visit(user, undefined, "/agents", { agentId: visible.agent.id });
    await expect(user.page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(notice.getByText("Needs you", { exact: true })).toHaveCount(0);
  });

  const [operations, jarvis] = await Promise.all([
    recovery(account, "Operations", "Review the release checklist."),
    question(account, "Jarvis", "Should I send the launch update?"),
  ]);

  await test.step("other agents' decisions are stacked without this agent's own recovery", async () => {
    await visit(user, undefined, "/agents", { agentId: visible.agent.id });
    await expect(user.page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(notice.getByText("Needs you", { exact: true })).toHaveCount(0);
    await expect(
      notice.getByRole("button", { name: "2 agents need you", exact: true }),
    ).toBeVisible();
    await user.page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(user.page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  });

  await test.step("recovery can be reviewed inline or opened in the Needs you inbox", async () => {
    // Its own page, as its own test had at HEAD.
    const user = await client(account);
    const panel = user.page.getByRole("dialog", { name: "Agent decision", exact: true });
    await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
    const originalUrl = user.page.url();
    await user.page
      .getByRole("button", { name: "Review Operations’s decisions", exact: true })
      .click();
    await expect(panel.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await panel.getByRole("link", { name: "Open in Needs you", exact: true }).click();
    const detail = user.page.getByRole("region", { name: "Decision details", exact: true });
    await expect(detail.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    expect(new URL(user.page.url()).searchParams.get("attentionId")).toBe(
      `turn:${operations.turn.context.turnId}`,
    );
    await user.page.goto(originalUrl);
    await user.page
      .getByRole("button", { name: "Review Operations’s decisions", exact: true })
      .click();
    await panel.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(
      panel.getByRole("heading", { name: "Nothing left to review", exact: true }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Done", exact: true }).click();
    expect(user.page.url()).toBe(originalUrl);
    await expect(
      user.page.getByRole("button", { name: "Review Operations’s decisions", exact: true }),
    ).toHaveCount(0);
  });
});
