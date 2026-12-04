import { addAgent, callTool, createAgent, startTurn } from "../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("mobile audit agent list creation messages and work", async ({ account, client }) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents");
  await expect(page.getByRole("button", { name: "New agent", exact: true }).first()).toBeVisible();
  await captureScreenshot(page, "mobile-agents-empty", { fullPage: false });
  await page.getByRole("button", { name: "New agent", exact: true }).first().click();
  await expect(page.getByLabel("Agent name", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-agents-create", { fullPage: false });
  await page.keyboard.press("Escape");
  const agent = await createAgent(account, "Mobile design reviewer");
  await visit(user, undefined, "/agents");
  const sidebar = page.getByRole("complementary", { name: "Agents", exact: true });
  const agentLink = sidebar
    .getByRole("region", { name: "Your agents", exact: true })
    .getByRole("link", { name: agent.name, exact: true });
  await expect(agentLink).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Needs you", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-agents-list", { fullPage: false });
  await agentLink.click();
  await expect(sidebar).not.toBeVisible();
  const back = page.getByRole("button", { name: "Back to agents", exact: true });
  await expect(back).toBeVisible();
  const start = page.getByRole("button", { name: "Start conversation", exact: true });
  await expect(start).toBeVisible();
  await captureScreenshot(page, "mobile-agent-messages-empty", { fullPage: false });
  await start.click();
  const editor = page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
  await expect(editor).toBeVisible();
  await editor.fill("Please review the mobile release.");
  await editor.press("Enter");
  await expect(
    page.getByRole("article").filter({ hasText: "Please review the mobile release." }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-agent-messages", { fullPage: false });
  await page.getByRole("radio", { name: "Work", exact: true }).click();
  await expect(page.getByRole("status", { name: "Loading work", exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole("list", { name: "Waiting work", exact: true })
      .getByText("Please review the mobile release.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-agent-work", { fullPage: false });
  const settings = page.getByRole("radio", { name: "Settings", exact: true });
  await expect(settings).toBeInViewport();
  const box = await settings.boundingBox();
  expect
    .soft(box!.x + box!.width, "agent settings action stays on screen")
    .toBeLessThanOrEqual(390);
  await back.click();
  await sidebar.getByRole("link", { name: "Needs you", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeInViewport();
});

test("mobile audit agent needs-you question and loaded work transcript", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Mobile research helper");
  const channel = await conversation(account);
  await addAgent(account, channel.id, agent.id);
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Choose a mobile release color.",
  });
  const turn = await startTurn(account, agent, channel.id, source);
  await callTool(account, turn, "reply", {
    body: "I need one detail first.",
    ask: {
      question: "Which color should the mobile launch use?",
      options: [
        { label: "Blue", description: "Use the current brand color." },
        { label: "Green", description: "Use the new release color." },
      ],
    },
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents");
  await page
    .getByRole("navigation", { name: "Agent views", exact: true })
    .getByRole("link", { name: /^Needs you/ })
    .click();
  await page
    .getByRole("list", { name: "Questions", exact: true })
    .getByRole("button", { name: /Which color should the mobile launch use/ })
    .click();
  const needsYou = page.getByRole("region", { name: "Decision details", exact: true });
  const option = needsYou.getByRole("radio", { name: /Blue/ });
  await expect(option).toBeVisible();
  await option.click();
  await expect(needsYou.locator("kbd").first()).toBeHidden();
  await captureScreenshot(page, "mobile-agent-needs-you-question", { fullPage: false });
  await needsYou.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Nothing needs you", exact: true })).toBeVisible();
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "work" });
  const work = page.getByRole("list", { name: "Running work", exact: true });
  await expect(work.getByRole("button").first()).toBeVisible();
  await captureScreenshot(page, "mobile-agent-work-populated", { fullPage: false });
  await work.getByRole("button").first().click();
  await page
    .getByRole("region", { name: "Work details", exact: true })
    .getByRole("button", { name: "Transcript", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "The transcript is on another desktop", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-agent-work-transcript", { fullPage: false });
});

for (const section of [
  "overview",
  "appearance",
  "running",
  "routines",
  "skills",
  "mcps",
] as const) {
  test(`mobile audit agent settings ${section}`, async ({ account, client }) => {
    const agent = await createAgent(account, "Mobile design reviewer");
    if (section === "routines" || section === "overview") {
      const response = await account.request.post("/api/v1/agent-work/routines", {
        data: {
          organizationId: account.organizationId,
          agentId: agent.id,
          name: "Morning mobile release review",
          prompt: "Summarize release risks.",
          cron: "0 9 * * 1-5",
          timezone: "UTC",
          enabled: true,
          destination: null,
        },
      });
      expect(response.ok()).toBe(true);
    }
    const user = await client(account);
    const { page } = user;
    await visit(user, undefined, "/agents", { agentId: agent.id, settings: section });
    const sheet = page.getByRole("region", { name: "Agent settings", exact: true });
    await expect(sheet).toBeVisible();
    if (section === "overview")
      await expect(sheet.getByLabel("Agent name")).toHaveValue(agent.name);
    if (section === "routines")
      await expect(sheet.getByRole("searchbox", { name: "Search routines" })).toBeVisible();
    if (section === "skills")
      await expect(sheet.getByRole("tab", { name: "Installed", exact: true })).toBeVisible();
    await captureScreenshot(page, `mobile-agent-settings-${section}`, { fullPage: false });
    for (let index = 0; index < (await sheet.getByRole("region").count()); index++) {
      await sheet.getByRole("region").nth(index).scrollIntoViewIfNeeded();
      await captureScreenshot(page, `mobile-agent-settings-${section}-section-${index + 1}`, {
        fullPage: false,
      });
    }
    const box = await sheet.boundingBox();
    expect.soft(box!.x).toBeGreaterThanOrEqual(0);
    expect.soft(box!.x + box!.width).toBeLessThanOrEqual(391);
    if (section === "skills") {
      for (const tab of ["Browse skills", "Updates"]) {
        await sheet.getByRole("tab", { name: tab, exact: true }).click();
        await captureScreenshot(page, `mobile-agent-skills-${tab.replaceAll(" ", "-")}`, {
          fullPage: false,
        });
      }
    }
    if (section === "routines") {
      await sheet.getByRole("button", { name: "New routine", exact: true }).click();
      const editor = page.getByRole("dialog", { name: "New routine", exact: true });
      await expect(editor).toBeVisible();
      for (const frequency of ["Every day", "Weekdays", "Weekly", "Custom"]) {
        await editor.getByRole("radio", { name: frequency, exact: true }).click();
        await captureScreenshot(page, `mobile-routine-${frequency.replaceAll(" ", "-")}`, {
          fullPage: false,
        });
      }
      const save = editor.getByRole("button", { name: "Create routine", exact: true });
      await expect.soft(save).toBeInViewport();
      await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Weekly mobile review");
      await editor
        .getByRole("textbox", { name: "What should it do?", exact: true })
        .fill("Review mobile workflows.");
      await editor.getByRole("radio", { name: "Weekly", exact: true }).click();
      await save.click();
      await expect(editor).toHaveCount(0);
      await sheet.getByRole("button", { name: "Edit Weekly mobile review", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "Edit Weekly mobile review", exact: true }),
      ).toBeVisible();
      await captureScreenshot(page, "mobile-routine-edit", { fullPage: false });
    }
  });
}
