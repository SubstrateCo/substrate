import { post, test } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Locator, type Page } from "@playwright/test";

async function hold(page: Page, row: Locator) {
  const bounds = await row.boundingBox();
  expect(bounds).not.toBeNull();
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 }],
  });
  return async () => {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  };
}

test("phone message actions appear on hold and the bottom rail stays aligned", async ({
  actors,
  browser,
}) => {
  const channel = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "channel",
    name: "Launch team",
    private: true,
    emails: [],
    shareHistory: true,
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "The launch checklist is ready for review.",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Let’s share feedback here before the release.",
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
    const row = page.getByRole("article").filter({ hasText: "The launch checklist is ready" });
    const toolbar = row.getByRole("group", { name: "Message actions", exact: true });
    await expect(row).toBeVisible();
    await expect(toolbar).toBeHidden();

    const rail = page.getByRole("navigation", { name: "Apps", exact: true });
    const controls = await rail.locator("a, button").all();
    expect(controls).toHaveLength(5);
    const reference = await controls[0]!.boundingBox();
    expect(reference).not.toBeNull();
    for (const control of controls) {
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
      expect(
        Math.abs(bounds!.y + bounds!.height / 2 - (reference!.y + reference!.height / 2)),
      ).toBeLessThan(1);
    }
    expect(await rail.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await captureScreenshot(page, "mobile-messages-resting");

    await row.tap();
    await expect(toolbar).toBeHidden();
    await row.dispatchEvent("pointerdown", {
      pointerType: "touch",
      isPrimary: true,
      clientX: 150,
      clientY: 230,
    });
    await row.dispatchEvent("pointermove", {
      pointerType: "touch",
      clientX: 150,
      clientY: 260,
    });
    await row.dispatchEvent("pointerup", { pointerType: "touch" });
    // Stay past the hold threshold: a scroll gesture must not reveal the actions later.
    await page.waitForTimeout(600);
    await expect(toolbar).toBeHidden();
    const release = await hold(page, row);
    await expect(toolbar).toBeVisible();
    await release();
    await captureScreenshot(page, "mobile-message-long-press");
    await toolbar.getByRole("button", { name: "React with thumbs up", exact: true }).tap();
    await expect(row.getByRole("button", { name: "👍, 1 reaction", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("article").filter({ hasText: "Let’s share feedback" }).tap();
    await expect(toolbar).toBeHidden();
    await captureScreenshot(page, "mobile-message-reacted");

    const releaseAgain = await hold(page, row);
    await expect(toolbar).toBeVisible();
    await releaseAgain();
    await toolbar.getByRole("button", { name: "React to message", exact: true }).tap();
    const picker = page.getByRole("dialog", { name: "Emoji", exact: true });
    await expect(picker).toBeVisible();
    await picker.getByRole("searchbox", { name: "Search emoji", exact: true }).fill("rocket");
    await picker.getByRole("button", { name: "rocket ship launch", exact: true }).tap();
    await expect(row.getByRole("button", { name: "🚀, 1 reaction", exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});
