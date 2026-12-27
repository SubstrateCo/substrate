import { post, test, type Actor } from "../../test-support/fixtures";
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
  await page.clock.install();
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

test("in a long chat, a hold opens the actions and one tap on Delete asks to confirm", async ({
  actors,
  browser,
}) => {
  const { context, page } = await phoneChannel(
    browser,
    actors.sender,
    "Cleanup",
    ["This message will be deleted."],
    numbered("Earlier update", 1, 26),
  );
  try {
    const sheet = actionSheet(page);
    const doomed = page.getByRole("article").filter({ hasText: "This message will be deleted." });
    await expect(doomed).toBeInViewport();
    // A press during the scroll guard would only stop the list. Check the touch target
    // is stable, then advance past the guard before dispatching the real touch.
    await doomed.tap({ trial: true });
    await page.clock.runFor(200);
    const release = await hold(page, doomed);
    await expect(sheet).toBeVisible();
    await release();
    // The list scrolls itself when content changes. The sheet must stay open.
    await page.clock.runFor(300);
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Delete message", exact: true }).tap();
    await expect(page.getByRole("dialog", { name: "Delete message?", exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});
