import { acceptCollaboration, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

for (const theme of ["light", "dark"]) {
  test(`mobile inbox uses a compact header and persistent unread highlight in ${theme}`, async ({
    account,
    actors,
    client,
  }) => {
    await actors.sender.request.post("/api/auth/update-user", { data: { name: "Maya Chen" } });
    const channel = await post<{ id: string }>(actors.sender, "messaging/conversations", {
      kind: "channel",
      name: "Design review",
      private: false,
      shareHistory: true,
      emails: [account.email],
    });
    await acceptCollaboration(account, channel.id);
    for (const [title, body] of [
      ["Launch checklist", "The release checklist is ready for your review."],
      ["Design review", "Please check the mobile spacing before we ship."],
    ]) {
      const root = await post<{ id: string }>(account, "messaging/messages", {
        conversationId: channel.id,
        body: title,
      });
      await post(actors.sender, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body,
      });
    }
    const user = await client(account);
    const { page } = user;
    await page.addInitScript((value) => localStorage.setItem("substrate-theme", value), theme);
    await visit(user, undefined, "/notifications");
    const feed = page.getByRole("region", { name: "Notification feed", exact: true });
    const header = feed.locator("header");
    await expect(header.getByRole("heading", { name: "Notifications" })).toBeVisible();
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(48);
    const readAll = header.getByRole("button", { name: "Mark all as read", exact: true });
    await expect(readAll).toBeVisible();
    const rows = feed.locator('[data-slot="item"]');
    await expect(rows).toHaveCount(2);
    const unread = rows.first();
    await expect(unread).toHaveAttribute("data-unread", "true");
    const background = await unread.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
    await unread.getByRole("button", { name: "Mark as read", exact: true }).click();
    await expect(unread).not.toHaveAttribute("data-unread", "true");
    const readBackground = await unread.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(readBackground).not.toBe(background);
    await captureScreenshot(page, `mobile-notifications-header-unread-${theme}`);
    await readAll.click();
    await expect(feed.locator('[data-unread="true"]')).toHaveCount(0);
    await expect(readAll).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
