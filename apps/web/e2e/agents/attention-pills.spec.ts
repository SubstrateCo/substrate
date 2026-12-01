import { callTool, claimTurn, createAgent, finishTurn } from "../test-support/agent-work";
import { post, test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

async function question(owner: Actor, name: string, prompt: string) {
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
  await finishTurn(owner, turn, { status: "completed", outcome: "asked" });
  return { agent, dm };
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
      test.setTimeout(90_000);
      const jarvis = await question(account, "Jarvis", "Should I send the launch announcement?");
      await question(account, "Nova", "Should I review the launch notes?");
      await question(account, "Atlas", "Should I update the release checklist?");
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
      for (const colorScheme of ["light", "dark"] as const) {
        await user.page.emulateMedia({ colorScheme });
        await editor.focus();
        await captureScreenshot(user.page, `agent-notice-${layout.name}-${colorScheme}`, {
          fullPage: false,
        });
        await stack.click();
        await expect(notice.getByRole("group", { name: "Agents needing you" })).toBeVisible();
        await checkLayout();
        await captureScreenshot(user.page, `agent-notice-${layout.name}-${colorScheme}-expanded`, {
          fullPage: false,
        });
        await stack.press("Escape");
        await editor.focus();
        await user.page.mouse.move(0, 0);
      }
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

test("attention pills group agents, expand accessibly, and hide decisions already on screen", async ({
  account,
  client,
}) => {
  test.setTimeout(90_000);
  const jarvis = await question(account, "Jarvis", "Should I send the launch announcement?");
  await question(account, "Nova", "Should I review the launch notes?");
  await question(account, "Atlas", "Should I update the release checklist?");
  const user = await client(account);
  await user.page.emulateMedia({ colorScheme: "dark" });
  await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
  const stack = user.page.getByRole("button", { name: "2 agents need you", exact: true });
  await expect(user.page.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
  await expect(stack).toHaveAttribute("aria-expanded", "false");
  await captureScreenshot(user.page, "attention-pills-collapsed");

  await stack.hover();
  const expanded = user.page.getByRole("group", { name: "Agents needing you", exact: true });
  await expect(expanded).toBeVisible();
  await expect(expanded.getByText("Nova", { exact: true })).toBeVisible();
  await expect(expanded.getByText("Atlas", { exact: true })).toBeVisible();
  await expect(expanded.getByText("Jarvis", { exact: true })).toHaveCount(0);
  await captureScreenshot(user.page, "attention-pills-expanded");
  await user.page.mouse.move(0, 0);
  await expect(stack).toHaveAttribute("aria-expanded", "false");
  await stack.focus();
  await expect(stack).toHaveAttribute("aria-expanded", "true");
  await stack.press("Escape");
  await expect(stack).toHaveAttribute("aria-expanded", "false");
  await stack.click();
  await expect(expanded).toBeVisible();
  await expanded.getByRole("link", { name: "Open request", exact: true }).first().click();
  await expect(
    user.page.getByRole("region", { name: "Decision details", exact: true }),
  ).toBeVisible();
  expect(new URL(user.page.url()).searchParams.get("attentionId")).toMatch(/^request:/);

  for (let i = 0; i < 40; i++)
    await post(account, "messaging/messages", {
      conversationId: jarvis.dm.id,
      body: `Launch context ${i + 1}: Keep the announcement clear, check the release notes, and wait for my decision before publishing.`,
    });
  await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
  const three = user.page.getByRole("button", { name: "3 agents need you", exact: true });
  await expect(three).toBeVisible();
  await three.hover();
  await expanded.getByRole("link", { name: "Show Jarvis’s work", exact: true }).click();
  await expect(user.page.getByRole("radio", { name: "Yes", exact: true })).toBeInViewport();
  await expect(stack).toBeVisible();
  await expect(three).toHaveCount(0);
  await user.page.getByRole("radio", { name: "Yes", exact: true }).check();
  await user.page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(user.page.getByText("Answered: Yes", { exact: false })).toBeVisible();
  await expect(stack).toBeVisible();
});

test("a single agent has a direct pill off screen and no pill after its question is answered", async ({
  account,
  client,
}) => {
  test.setTimeout(90_000);
  const jarvis = await question(account, "Jarvis", "Should I send the announcement?");
  for (let i = 0; i < 70; i++)
    await post(account, "messaging/messages", {
      conversationId: jarvis.dm.id,
      body: `Background ${i + 1}: Keep this context for the launch review.`,
    });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: jarvis.agent.id });
  const notice = user.page.getByRole("status", { name: "Agent status", exact: true }).last();
  await expect(notice.getByText("Needs your answer", { exact: true })).toBeVisible();
  await expect(notice.getByRole("button", { name: /agents need you/ })).toHaveCount(0);
  await notice.getByRole("link", { name: "Show Jarvis’s work", exact: true }).click();
  const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(thread.getByRole("radio", { name: "Yes", exact: true })).toBeInViewport();
  await thread.getByRole("radio", { name: "Yes", exact: true }).check();
  await thread.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(thread.getByText("Answered: Yes", { exact: false })).toBeVisible();
  await expect(
    user.page.getByRole("link", { name: "Show Jarvis’s work", exact: true }),
  ).toHaveCount(0);
  await expect(user.page.getByRole("link", { name: "Open request", exact: true })).toHaveCount(0);
});

test("visible recovery controls do not produce a redundant attention pill", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Jarvis");
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the launch checklist.",
  });
  const turn = await claimTurn(account, agent, {
    ...source,
    conversationId: dm.id,
    threadId: null,
  });
  await finishTurn(account, turn, {
    status: "needs_attention",
    attentionReason: "unfinished_tool",
    error: "The desktop stopped during a tool call.",
  });
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id });
  await expect(user.page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  const notice = user.page.getByRole("status", { name: "Agent status", exact: true });
  await expect(notice.getByText("Needs you", { exact: true })).toHaveCount(0);
  await user.page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(user.page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
});
