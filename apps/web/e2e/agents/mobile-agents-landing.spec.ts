import { claimTurn, createAgent, finishTurn } from "../test-support/agents/agent-work";
import { post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true });

test("phone Agents landing lists every owned agent, opens messages in one tap, retries errors, and marks active work in Messages", async ({
  account,
  client,
}) => {
  const [release, research] = await Promise.all([
    createAgent(account, "Release helper"),
    createAgent(account, "Research helper"),
  ]);
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    private: true,
    agentIds: [release.id],
  });
  await post(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Prepare the launch review",
  });
  // Each step opens its own page, as each was its own test at HEAD.
  let user = await client(account);
  let page = user.page;
  const open = async () => {
    user = await client(account);
    page = user.page;
  };
  const sidebar = () => page.getByRole("complementary", { name: "Agents", exact: true });
  const needsYouLink = () => sidebar().getByRole("link", { name: "Needs you", exact: true });
  const agentList = () => sidebar().getByRole("region", { name: "Your agents", exact: true });
  const landingLayout = async (width: number) => {
    await expect(needsYouLink()).toBeVisible();
    for (const agent of [release, research]) {
      const link = agentList().getByRole("link", { name: agent.name, exact: true });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole("button", { name: /^Agents sections:/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Nothing needs you" })).not.toBeVisible();
    const needsBox = await needsYouLink().boundingBox();
    const agentsBox = await agentList().boundingBox();
    expect(needsBox!.y + needsBox!.height).toBeLessThanOrEqual(agentsBox!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  };

  for (const width of [320, 390]) {
    await test.step(`the landing lists every agent and opens Needs you and messages in one tap at ${width}px`, async () => {
      if (width !== 320) await open();
      await page.setViewportSize({ width, height: 844 });
      await visit(user, undefined, "/agents");
      await landingLayout(width);
      await needsYouLink().click();
      await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
      await expect(sidebar()).not.toBeVisible();
      await expect(page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
      await page.getByRole("button", { name: "Back to agents", exact: true }).click();
      await expect(sidebar()).toBeVisible();

      await agentList().getByRole("link", { name: release.name, exact: true }).click();
      await expect(
        page.getByRole("article").filter({ hasText: "Prepare the launch review" }),
      ).toBeVisible();
      await expect(page.getByRole("radio", { name: "Messages", exact: true })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(sidebar()).not.toBeVisible();
      await page.getByRole("button", { name: "Back to agents", exact: true }).click();
      await expect(
        agentList().getByRole("link", { name: research.name, exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });
  }

  await test.step("the landing exposes catalog errors and retry without a dropdown", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    let failing = true;
    await page.route("**/api/v1/agents/list", (route) =>
      failing
        ? route.fulfill({
            status: 503,
            json: { success: false, error: { code: "INTERNAL_ERROR", message: "Unavailable" } },
          })
        : route.continue(),
    );
    await visit(user, undefined, "/agents");
    const agents = page.getByRole("region", { name: "Your agents", exact: true });
    await expect(agents.getByRole("alert")).toContainText("Couldn’t load agents");
    failing = false;
    await agents.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(agents.getByRole("link", { name: release.name, exact: true })).toBeVisible();
  });

  await test.step("the Messages sidebar shows an agent work dot only during active work", async () => {
    // As at HEAD, this agent has a DM without messages before the page opens.
    const ops = await createAgent(account, "Ops helper");
    const opsDm = await post<{ id: string }>(account, "messaging/conversations", {
      kind: "agent_dm",
      private: true,
      agentIds: [ops.id],
    });
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(user, undefined, "/messages");
    const conversations = page.getByRole("complementary", { name: "Conversations", exact: true });
    const row = conversations.getByRole("link", { name: new RegExp(ops.name) }).last();
    await expect(row).toBeVisible();
    await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toHaveCount(0);
    const root = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: opsDm.id,
      body: "Review the launch plan",
    });
    const turn = await claimTurn(account, ops, {
      id: root.id,
      conversationId: opsDm.id,
      threadId: null,
    });
    await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toBeVisible();
    await finishTurn(account, turn, { status: "completed", outcome: "silent" });
    await expect(row.getByRole("img", { name: "Agent is working", exact: true })).toHaveCount(0);
  });
});
