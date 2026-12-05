import { addAgent, callTool, createAgent, startTurn } from "../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("mobile agents: list, creation, messages, work, a needs-you question and a remote transcript", async ({
  account,
  client,
}) => {
  await test.step("the list creates agents and opens an agent's messages and work", async () => {
    // As at HEAD, the page opens before the owner has any agent.
    const user = await client(account);
    const { page } = user;
    await visit(user, undefined, "/agents");
    await expect(
      page.getByRole("button", { name: "New agent", exact: true }).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "New agent", exact: true }).first().click();
    await expect(page.getByLabel("Agent name", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    const agent = await createAgent(account, "Mobile design reviewer");
    await visit(user, undefined, "/agents");
    const sidebar = page.getByRole("complementary", { name: "Agents", exact: true });
    const agentLink = sidebar
      .getByRole("region", { name: "Your agents", exact: true })
      .getByRole("link", { name: agent.name, exact: true });
    await expect(agentLink).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Needs you", exact: true })).toBeVisible();
    await agentLink.click();
    await expect(sidebar).not.toBeVisible();
    const back = page.getByRole("button", { name: "Back to agents", exact: true });
    await expect(back).toBeVisible();
    const start = page.getByRole("button", { name: "Start conversation", exact: true });
    await expect(start).toBeVisible();
    await start.click();
    const editor = page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
    await expect(editor).toBeVisible();
    await editor.fill("Please review the mobile release.");
    await editor.press("Enter");
    await expect(
      page.getByRole("article").filter({ hasText: "Please review the mobile release." }),
    ).toBeVisible();
    await page.getByRole("radio", { name: "Work", exact: true }).click();
    await expect(page.getByRole("status", { name: "Loading work", exact: true })).toHaveCount(0);
    await expect(
      page
        .getByRole("list", { name: "Waiting work", exact: true })
        .getByText("Please review the mobile release.", { exact: true }),
    ).toBeVisible();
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

  await test.step("a needs-you question is answered and the work shows where its transcript is", async () => {
    const helper = await createAgent(account, "Mobile research helper");
    const channel = await conversation(account);
    await addAgent(account, channel.id, helper.id);
    const source = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: channel.id,
      body: "Choose a mobile release color.",
    });
    const turn = await startTurn(account, helper, channel.id, source);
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
    // Its own page, as its own test had at HEAD.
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
    await needsYou.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Nothing needs you", exact: true }),
    ).toBeVisible();
    await visit(user, undefined, "/agents", { agentId: helper.id, view: "work" });
    const work = page.getByRole("list", { name: "Running work", exact: true });
    await expect(work.getByRole("button").first()).toBeVisible();
    await work.getByRole("button").first().click();
    await page
      .getByRole("region", { name: "Work details", exact: true })
      .getByRole("button", { name: "Transcript", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "The transcript is on another desktop", exact: true }),
    ).toBeVisible();
  });
});

test("mobile agent settings sections fit the screen and save a weekly routine", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Mobile design reviewer");
  // Each section opens its own page, as each was its own test at HEAD.
  let user = await client(account);
  let page = user.page;
  const sheet = () => page.getByRole("region", { name: "Agent settings", exact: true });
  // At HEAD only the overview and routines sections had a routine, so those run last.
  for (const section of [
    "appearance",
    "running",
    "skills",
    "mcps",
    "overview",
    "routines",
  ] as const) {
    await test.step(`settings ${section}`, async () => {
      if (section === "overview") {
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
      if (section !== "appearance") {
        user = await client(account);
        page = user.page;
      }
      await visit(user, undefined, "/agents", { agentId: agent.id, settings: section });
      await expect(sheet()).toBeVisible();
      if (section === "overview")
        await expect(sheet().getByLabel("Agent name")).toHaveValue(agent.name);
      if (section === "routines")
        await expect(sheet().getByRole("searchbox", { name: "Search routines" })).toBeVisible();
      if (section === "skills")
        await expect(sheet().getByRole("tab", { name: "Installed", exact: true })).toBeVisible();
      const box = await sheet().boundingBox();
      expect.soft(box!.x).toBeGreaterThanOrEqual(0);
      expect.soft(box!.x + box!.width).toBeLessThanOrEqual(391);
      if (section === "skills") {
        // The other skills tabs open by touch on a phone.
        for (const tab of ["Browse skills", "Updates"]) {
          await sheet().getByRole("tab", { name: tab, exact: true }).click();
          await expect(sheet().getByRole("tab", { name: tab, exact: true })).toHaveAttribute(
            "aria-selected",
            "true",
          );
        }
      }
    });
  }
  await test.step("a weekly routine saves from the phone editor", async () => {
    await sheet().getByRole("button", { name: "New routine", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "New routine", exact: true });
    await expect(editor).toBeVisible();
    for (const frequency of ["Every day", "Weekdays", "Weekly", "Custom"])
      await editor.getByRole("radio", { name: frequency, exact: true }).click();
    const save = editor.getByRole("button", { name: "Create routine", exact: true });
    await expect.soft(save).toBeInViewport();
    await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Weekly mobile review");
    await editor
      .getByRole("textbox", { name: "What should it do?", exact: true })
      .fill("Review mobile workflows.");
    await editor.getByRole("radio", { name: "Weekly", exact: true }).click();
    await save.click();
    await expect(editor).toHaveCount(0);
    await sheet().getByRole("button", { name: "Edit Weekly mobile review", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Edit Weekly mobile review", exact: true }),
    ).toBeVisible();
  });
});
