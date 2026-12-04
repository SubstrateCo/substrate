import { createAgent } from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("phone Messages keeps the five latest visits across channels, people, and agents", async ({
  actors,
  client,
}) => {
  const agent = await createAgent(actors.sender, "Release helper");
  const channels = await Promise.all(
    ["Launch", "Design", "Engineering", "Planning"].map((name) =>
      post<{ id: string; name: string }>(actors.sender, "messaging/conversations", {
        kind: "channel",
        name,
        private: true,
      }),
    ),
  );
  const humanDm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "dm",
    emails: [actors.member.email],
  });
  const agentDm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const visits = [
    channels[0],
    { ...humanDm, name: actors.member.name },
    channels[1],
    { ...agentDm, name: agent.name },
    channels[2],
    channels[3],
  ];
  const user = await client(actors.sender);
  const { page } = user;
  const sidebar = page.getByRole("complementary", { name: "Conversations", exact: true });
  const recent = sidebar.getByRole("region", { name: "Recent conversations", exact: true });
  const recentLinks = recent.getByRole("link");

  for (const conversation of visits) {
    await visit(user, conversation.id);
    await expect(
      page.getByRole("textbox", { name: `Message ${conversation.name}`, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to conversations", exact: true }).tap();
    await expect(recentLinks.first()).toHaveAttribute(
      "href",
      new RegExp(`conversationId=${conversation.id}`),
    );
  }

  // New activity in the oldest visit must not replace the person's latest visits.
  await post(actors.sender, "messaging/messages", {
    conversationId: channels[0].id,
    body: "New activity does not change the visit order.",
  });
  await visit(user, undefined, "/messages");
  const expected = visits.slice(1).reverse();
  await expect(sidebar).toBeVisible();
  for (const [index, conversation] of expected.entries()) {
    await expect(
      recentLinks.nth(index).getByText(conversation.name, { exact: true }),
    ).toBeVisible();
    await expect(recentLinks.nth(index)).toHaveAttribute(
      "href",
      new RegExp(`conversationId=${conversation.id}`),
    );
  }
  await expect(recentLinks).toHaveCount(5);
  await expect(recent.getByRole("link", { name: channels[0].name, exact: true })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("conversationId")).toBe(false);

  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((chosen) => localStorage.setItem("substrate-theme", chosen), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const [index, conversation] of expected.entries()) {
      await expect(
        recentLinks.nth(index).getByText(conversation.name, { exact: true }),
      ).toBeVisible();
      await expect(recentLinks.nth(index)).toHaveAttribute(
        "href",
        new RegExp(`conversationId=${conversation.id}`),
      );
    }
    await expect(recent).toBeInViewport();
    await captureScreenshot(page, `mobile-messages-recent-conversations-${theme}`, {
      fullPage: false,
    });
  }

  // Both DM kinds remain real, keyboard-accessible links to the selected conversation.
  for (const conversation of [visits[3], visits[1]]) {
    const link = recentLinks.filter({
      has: page.getByText(conversation.name, { exact: true }),
    });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`conversationId=${conversation.id}`));
    await expect(sidebar).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: `Message ${conversation.name}`, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to conversations", exact: true }).tap();
    await expect(recentLinks.first()).toHaveAttribute(
      "href",
      new RegExp(`conversationId=${conversation.id}`),
    );
    await expect(recentLinks).toHaveCount(5);
    await expect(link).toHaveCount(1);
  }
});
