import { post, test, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { numbered, postAll } from "../seed-messages";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";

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

/** Posts the filler in any order, then each body in order. */
async function phoneChannel(
  browser: Browser,
  actor: Actor,
  name: string,
  bodies: string[],
  filler: string[] = [],
) {
  const channel = await post<{ id: string }>(actor, "messaging/conversations", {
    kind: "channel",
    name,
    private: true,
    emails: [],
  });
  await postAll(actor, { conversationId: channel.id }, filler);
  for (const body of bodies)
    await post(actor, "messaging/messages", { conversationId: channel.id, body });
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    storageState: actor.state,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(`/messages?workspaceId=${actor.organizationId}&conversationId=${channel.id}`);
  return { context, page };
}

const actionSheet = (page: Page) =>
  page.getByRole("dialog", { name: "Message actions", exact: true });

test("swiping from nested message text keeps touch capture and opens the intended thread", async ({
  actors,
  browser,
}) => {
  const body = "Review the revised launch date";
  const { context, page } = await phoneChannel(browser, actors.sender, "Planning", [
    "Earlier message",
    body,
  ]);
  try {
    const text = page.getByRole("article").getByText(body, { exact: true });
    await expect(text).toBeInViewport();
    const bounds = (await text.boundingBox())!;
    const x = bounds.x + 24;
    const y = bounds.y + bounds.height / 2;
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const offset of [18, 36, 54, 72, 90]) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + offset, y }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const thread = page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(thread.getByText(body, { exact: true })).toBeVisible();
    await expect(thread.getByRole("textbox", { name: "Reply in thread" })).toBeEditable();
    // A browser fling must not consume the next tap as a scroll stop.
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: /^Chat(?:,|$)/ })
      .tap();
    await expect(page.getByRole("complementary", { name: "Conversations" })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("phone message actions open in a sheet on hold and the bottom rail stays aligned", async ({
  actors,
  browser,
}) => {
  const { context, page } = await phoneChannel(browser, actors.sender, "Launch team", [
    "The launch checklist is ready for review.",
    "Let’s share feedback here before the release.",
  ]);
  try {
    const row = page.getByRole("article").filter({ hasText: "The launch checklist is ready" });
    const sheet = actionSheet(page);
    await expect(row).toBeVisible();
    await expect(row.getByRole("group", { name: "Message actions", exact: true })).toBeHidden();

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
    await expect(sheet).toBeHidden();
    await page.clock.install();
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
    // Move the page clock past the hold threshold: a scroll gesture must not open the actions later.
    await page.clock.fastForward(600);
    await expect(sheet).toBeHidden();

    const release = await hold(page, row);
    await expect(sheet).toBeVisible();
    await release();
    await expect(sheet.getByRole("button", { name: "Copy message", exact: true })).toBeVisible();
    await captureScreenshot(page, "mobile-message-actions-sheet", { fullPage: false });
    await sheet.getByRole("button", { name: "React with thumbs up", exact: true }).tap();
    await expect(sheet).toBeHidden();
    await expect(row.getByRole("button", { name: "👍, 1 reaction", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await captureScreenshot(page, "mobile-message-reacted");

    const releaseAgain = await hold(page, row);
    await expect(sheet).toBeVisible();
    await releaseAgain();
    await sheet.getByRole("button", { name: "React to message", exact: true }).tap();
    const picker = page.getByRole("dialog", { name: "Emoji", exact: true });
    await expect(picker).toBeVisible();
    await picker.getByRole("searchbox", { name: "Search emoji", exact: true }).fill("rocket");
    await picker.getByRole("button", { name: "rocket ship launch", exact: true }).tap();
    await expect(row.getByRole("button", { name: "🚀, 1 reaction", exact: true })).toBeVisible();
    await expect(sheet).toBeHidden();
  } finally {
    await context.close();
  }
});

test("in a long chat, a hold opens the actions and one tap on Delete asks to confirm", async ({
  actors,
  browser,
}) => {
  const { context, page } = await phoneChannel(
    browser,
    actors.sender,
    "Cleanup",
    ["This message will be edited.", "This message will be deleted."],
    numbered("Earlier update", 1, 26),
  );
  try {
    const sheet = actionSheet(page);
    const doomed = page.getByRole("article").filter({ hasText: "This message will be deleted." });
    await expect(doomed).toBeInViewport();
    // A press right after a scroll stops the scroll instead of opening actions. Wait until the
    // list has finished scrolling to the latest message, as a person would.
    await expect
      .poll(async () => {
        const top = await doomed.evaluate((element) => element.getBoundingClientRect().top);
        await page.waitForTimeout(200);
        return top === (await doomed.evaluate((element) => element.getBoundingClientRect().top));
      })
      .toBe(true);
    const release = await hold(page, doomed);
    await expect(sheet).toBeVisible();
    await release();
    // The list scrolls itself when content changes. The sheet must stay open.
    await page.waitForTimeout(300);
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Delete message", exact: true }).tap();
    await expect(page.getByRole("dialog", { name: "Delete message?", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();

    const edited = page.getByRole("article").filter({ hasText: "This message will be edited." });
    const releaseEdited = await hold(page, edited);
    await expect(sheet).toBeVisible();
    await releaseEdited();
    await sheet.getByRole("button", { name: "Edit message", exact: true }).tap();
    await expect(sheet).toBeHidden();
    await expect(edited.getByRole("textbox")).toBeFocused();
  } finally {
    await context.close();
  }
});
