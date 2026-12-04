import { claimTurn, createAgent, finishTurn } from "../test-support/agents/agent-work";
import { post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true });

for (const width of [320, 390]) {
  test(`phone Agents landing lists every owned agent and opens messages in one tap at ${width}px`, async ({
    account,
    client,
  }) => {
    const release = await createAgent(account, "Release helper");
    const research = await createAgent(account, "Research helper");
    const dm = await post<{ id: string }>(account, "messaging/conversations", {
      kind: "agent_dm",
      private: true,
      agentIds: [release.id],
    });
    await post(account, "messaging/messages", {
      conversationId: dm.id,
      body: "Prepare the launch review",
    });
    const user = await client(account);
    const { page } = user;
    await page.setViewportSize({ width, height: 844 });
    await visit(user, undefined, "/agents");
    const sidebar = page.getByRole("complementary", { name: "Agents", exact: true });
    const needsYou = sidebar.getByRole("link", { name: "Needs you", exact: true });
    const agents = sidebar.getByRole("region", { name: "Your agents", exact: true });
    await expect(needsYou).toBeVisible();
    for (const agent of [release, research]) {
      const link = agents.getByRole("link", { name: agent.name, exact: true });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole("button", { name: /^Agents sections:/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Nothing needs you" })).not.toBeVisible();
    const needsBox = await needsYou.boundingBox();
    const agentsBox = await agents.boundingBox();
    expect(needsBox!.y + needsBox!.height).toBeLessThanOrEqual(agentsBox!.y);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await captureScreenshot(page, `mobile-agents-landing-${width}-${theme}`, { fullPage: false });
    }

    await needsYou.click();
    await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
    await expect(sidebar).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await captureScreenshot(page, `mobile-agents-needs-you-${width}-${theme}`, {
        fullPage: false,
      });
    }
    await page.getByRole("button", { name: "Back to agents", exact: true }).click();
    await expect(sidebar).toBeVisible();

    await agents.getByRole("link", { name: release.name, exact: true }).click();
    await expect(
      page.getByRole("article").filter({ hasText: "Prepare the launch review" }),
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: "Messages", exact: true })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(sidebar).not.toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await captureScreenshot(page, `mobile-agents-messages-${width}-${theme}`, {
        fullPage: false,
      });
    }
    await page.getByRole("button", { name: "Back to agents", exact: true }).click();
    await expect(agents.getByRole("link", { name: research.name, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}

test("phone Agents landing exposes catalog errors and retry without a dropdown", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release helper");
  const user = await client(account);
  await user.page.setViewportSize({ width: 390, height: 844 });
  let failing = true;
  await user.page.route("**/api/v1/agents/list", (route) =>
    failing
      ? route.fulfill({
          status: 503,
          json: { success: false, error: { code: "INTERNAL_ERROR", message: "Unavailable" } },
        })
      : route.continue(),
  );
  await visit(user, undefined, "/agents");
  const agents = user.page.getByRole("region", { name: "Your agents", exact: true });
  await expect(agents.getByRole("alert")).toContainText("Couldn’t load agents");
  failing = false;
  await agents.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(agents.getByRole("link", { name: agent.name, exact: true })).toBeVisible();
});

test("phone Messages sidebar shows an agent work dot only during active work", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release helper");
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    private: true,
    agentIds: [agent.id],
  });
  const user = await client(account);
  const { page } = user;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/messages");
  const sidebar = page.getByRole("complementary", { name: "Conversations", exact: true });
  const row = sidebar.getByRole("link", { name: new RegExp(agent.name) }).last();
  await expect(row).toBeVisible();
  await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toHaveCount(0);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Review the launch plan",
  });
  const turn = await claimTurn(account, agent, {
    id: root.id,
    conversationId: dm.id,
    threadId: null,
  });
  await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await captureScreenshot(page, `mobile-messages-agent-working-${theme}`, { fullPage: false });
  }
  await finishTurn(account, turn, { status: "completed", outcome: "silent" });
  await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toHaveCount(0);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await captureScreenshot(page, `mobile-messages-agent-idle-${theme}`, { fullPage: false });
  }
});
