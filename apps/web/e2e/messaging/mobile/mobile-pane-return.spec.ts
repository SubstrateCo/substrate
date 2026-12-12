import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: "no-preference",
});

test("switching apps keeps the Chat view and the place in the conversation list", async ({
  account,
  client,
}) => {
  const channels = [];
  for (let i = 0; i < 14; i++) channels.push(await conversation(account));
  const user = await client(account);
  const { page } = user;
  await visit(user);
  const list = page.getByRole("complementary", { name: "Conversations" });
  const scroller = list.locator('[data-slot="page-sidebar-content"]');
  await expect(conversationButton(page, channels.at(-1)!.name)).toBeVisible();
  await scroller.evaluate((el) => {
    el.scrollTop = 260;
  });
  const top = await scroller.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  const nav = page.getByRole("navigation", { name: "Apps", exact: true });
  const switchTabs = async () => {
    await nav.getByRole("link", { name: /^Agents/ }).tap();
    await expect(page).toHaveURL(/\/agents/);
    await nav.getByRole("link", { name: /^Chat/ }).tap();
    await expect(list).toBeVisible();
  };
  await switchTabs();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(top);
  const visible = list.locator("[data-conversation-item]").nth(6);
  await visible.tap();
  const back = page.getByRole("button", { name: "Back to conversations" });
  await expect(back).toBeVisible();
  await nav.getByRole("link", { name: /^Agents/ }).tap();
  await expect(page).toHaveURL(/\/agents/);
  await nav.getByRole("link", { name: /^Chat/ }).tap();
  await back.tap();
  await expect(list).toBeVisible();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(top);
  await page.getByRole("button", { name: "Recent", exact: true }).tap();
  await switchTabs();
  await expect(page.getByRole("button", { name: "Recent", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("phone thread return preserves the channel draft and does not reopen the thread on Back", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Review the launch plan",
  });
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Ready for review",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user);
  await conversationButton(page, channel.name).click();
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Keep this unsent channel draft");
  await page.getByRole("button", { name: "1 reply", exact: true }).click();
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await thread.getByRole("textbox", { name: "Reply in thread" }).fill("Keep this reply draft");
  await thread.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(editor).toHaveText("Keep this unsent channel draft");
  await page.goBack();
  await expect(page).not.toHaveURL(/conversationId=|messageId=/);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
  await expect(page).not.toHaveURL(/messageId=/);
  await expect(editor).toHaveText("Keep this unsent channel draft");
  await page.getByRole("button", { name: "1 reply", exact: true }).click();
  await expect(thread.getByRole("textbox", { name: "Reply in thread" })).toHaveText(
    "Keep this reply draft",
  );
});
