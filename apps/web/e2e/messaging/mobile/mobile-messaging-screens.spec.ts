import { conversation, post, send, test } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function capture(page: Page, name: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${name} must not overflow the phone viewport`,
  ).toBe(true);
  await captureScreenshot(page, `mobile-${name}`, { fullPage: false });
}

test("phone messaging navigation, thread, people, and creation screens", async ({
  actors,
  browser,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Let’s review the launch plan together.",
  });
  await post(actors.member, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "The release notes are ready.",
  });
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    storageState: actors.sender.state,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(
      `/messages?workspaceId=${actors.sender.organizationId}&conversationId=${channel.id}`,
    );
    const row = page.getByRole("article").filter({ hasText: "Let’s review the launch plan" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /^1 reply/ }).tap();
    const thread = page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(thread.getByText("The release notes are ready.", { exact: true })).toBeVisible();
    await expect(
      thread.getByRole("textbox", { name: "Reply in thread", exact: true }),
    ).toBeInViewport();
    await capture(page, "thread");
    await send(page, "I’ll check the checklist next.", "Reply in thread");
    await expect(thread.getByText("I’ll check the checklist next.", { exact: true })).toBeVisible();
    await thread.getByRole("button", { name: "Close thread", exact: true }).tap();

    await page.getByRole("button", { name: "Members, 2 members", exact: true }).tap();
    await expect(page.getByRole("listitem").filter({ hasText: actors.member.name })).toBeVisible();
    await capture(page, "conversation-members");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Add people and agents", exact: true }).tap();
    await expect(
      page.getByRole("combobox", { name: "People and agents", exact: true }),
    ).toBeVisible();
    await capture(page, "conversation-add-people");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Conversation actions", exact: true }).tap();
    await expect(page.getByRole("menuitem", { name: "Delete channel", exact: true })).toBeVisible();
    await capture(page, "conversation-actions");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Back to conversations", exact: true }).tap();
    const sidebar = page.getByRole("complementary", { name: "Conversations", exact: true });
    await expect(sidebar).toBeVisible();
    await capture(page, "conversations");
    await sidebar.getByRole("button", { name: "New channel", exact: true }).tap();
    await expect(page.getByRole("dialog", { name: "New channel", exact: true })).toBeVisible();
    await capture(page, "new-channel");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "New message", exact: true }).tap();
    await expect(page.getByRole("combobox", { name: "Search people", exact: true })).toHaveCSS(
      "font-size",
      "16px",
    );
    await page.getByRole("option", { name: "New direct message", exact: true }).tap();
    await expect(page.getByRole("combobox", { name: "To", exact: true })).toBeVisible();
    await capture(page, "new-direct-message");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New message", exact: true }).tap();
    await page.getByRole("option", { name: "New group message", exact: true }).tap();
    await expect(
      page.getByRole("textbox", { name: "Group name (optional)", exact: true }),
    ).toBeVisible();
    await capture(page, "new-group-message");
  } finally {
    await context.close();
  }
});

test("phone attachments, image viewer, and composer fit a short screen", async ({
  actors,
  browser,
}) => {
  const channel = await conversation(actors.sender);
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    storageState: actors.sender.state,
    viewport: { width: 320, height: 640 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(
      `/messages?workspaceId=${actors.sender.organizationId}&conversationId=${channel.id}`,
    );
    const zone = page.getByRole("region", { name: "Message attachments", exact: true });
    await expect(zone.getByRole("textbox")).toBeVisible();
    const editor = zone.getByRole("textbox");
    await expect(editor).toHaveCSS("font-size", "16px");
    await expect(zone.locator('[aria-hidden="true"]').filter({ hasText: /^Message / })).toHaveCSS(
      "font-size",
      "16px",
    );
    await editor.fill("Phone text stays readable.");
    await expect(editor).toHaveCSS("font-size", "16px");
    await editor.blur();
    await expect(editor).toHaveCSS("font-size", "16px");
    await editor.fill("");
    await zone.getByLabel("Choose attachment files").setInputFiles({
      name: "workspace-icon.png",
      mimeType: "image/png",
      buffer: await readFile(new URL("../../../../desktop/assets/icon.png", import.meta.url)),
    });
    await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
    await expect(zone.getByRole("button", { name: "Send", exact: true })).toBeInViewport();
    await capture(page, "attachment-draft-320");
    await zone.getByRole("button", { name: "Send", exact: true }).tap();
    await page.getByRole("button", { name: "Preview workspace-icon.png", exact: true }).tap();
    const viewer = page.getByRole("dialog", { name: "workspace-icon.png", exact: true });
    await expect(
      viewer.getByRole("img", { name: "workspace-icon.png", exact: true }),
    ).toBeVisible();
    await expect(
      viewer.getByRole("button", { name: "Close image viewer", exact: true }),
    ).toBeInViewport();
    await capture(page, "image-viewer-320");
    await viewer.getByRole("button", { name: "Close image viewer", exact: true }).tap();
    // Phones drop the format buttons and keep emoji, files, and Send on the composer row.
    for (const format of ["Bold", "Italic", "Code"])
      await expect(zone.getByRole("button", { name: format, exact: true })).toBeHidden();
    await expect(zone.getByRole("button", { name: "Send", exact: true })).toBeInViewport();
    await capture(page, "composer-without-format-buttons");
  } finally {
    await context.close();
  }
});
