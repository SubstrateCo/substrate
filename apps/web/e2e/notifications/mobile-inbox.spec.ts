import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("touch swipes persist read and unread, vertical scroll does not triage, and undo restores the group", async ({
  account,
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Review",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Please check the mobile spacing.",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await page.getByRole("button", { name: "Updates", exact: true }).click();
  const list = page.getByRole("region", { name: "Notification activity" });
  const row = list.getByRole("listitem").first();
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (dx: number, dy = 0) => {
    const box = (await row.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 6; step++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + (dx * step) / 6, y: y + (dy * step) / 6 }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe(0, 90);
  await expect(row.getByRole("button", { name: "Mark as read", exact: true })).toBeVisible();
  await swipe(110);
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row.getByRole("button", { name: "Mark as read", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
  await page.getByRole("button", { name: "Show all updates", exact: true }).click();
  await expect(row.getByRole("button", { name: "Mark as unread", exact: true })).toBeVisible();
  await swipe(-110);
  await expect(row.getByRole("button", { name: "Mark as read", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Updates", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await cdp.detach();
});
