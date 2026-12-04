import { conversation, conversationButton, test } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("a phone starts at the conversation list and switches threads from the header", async ({
  actors,
  browser,
}) => {
  const [first, second] = await Promise.all([
    conversation(actors.sender),
    conversation(actors.sender),
  ]);
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    storageState: actors.sender.state,
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("substrate-theme", "dark"));
    await page.goto(`/messages?workspaceId=${actors.sender.organizationId}`);
    const list = page.getByRole("complementary", { name: "Conversations", exact: true });
    await expect(list).toBeVisible();
    await captureScreenshot(page, "mobile-conversation-list", { fullPage: false });

    await conversationButton(page, first.name).tap();
    await expect(list).toBeHidden();
    await expect(page.getByRole("textbox", { name: `Message ${first.name}` })).toBeVisible();
    const back = page.getByRole("button", { name: "Back to conversations", exact: true });
    await expect(back).toBeInViewport();
    await captureScreenshot(page, "mobile-conversation-back", { fullPage: false });

    await back.tap();
    await conversationButton(page, second.name).tap();
    await expect(page.getByRole("textbox", { name: `Message ${second.name}` })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await context.close();
  }
});

test("the phone status bar color follows the chosen theme", async ({ actors, browser }) => {
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    storageState: actors.sender.state,
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    for (const [theme, color] of [
      ["dark", "#101213"],
      ["light", "#f6f7f8"],
    ] as const) {
      const page = await context.newPage();
      await page.addInitScript((chosen) => localStorage.setItem("substrate-theme", chosen), theme);
      await page.goto(`/messages?workspaceId=${actors.sender.organizationId}`);
      await expect(page.locator("html")).toHaveClass(new RegExp(theme));
      // Both the light and the dark system entries follow the theme the person chose.
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
              (meta) => meta.content,
            ),
          ),
        )
        .toEqual([color, color]);
      await page.close();
    }
  } finally {
    await context.close();
  }
});
