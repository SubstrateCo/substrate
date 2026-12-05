import { test } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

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
