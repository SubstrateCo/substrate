import { conversation, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("similar thread roots do not keep a stale highlight after switching or closing the thread", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  for (const reply of ["I’ll review the first draft.", "I’ll review the updated draft."]) {
    const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "Please review the proposal before our next meeting.",
    });
    await post(actors.member, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body: reply,
    });
  }
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const timeline = page.getByRole("log", { name: "Messages", exact: true }).first();
  const roots = timeline.getByRole("article").filter({
    has: page.getByText("Please review the proposal before our next meeting.", { exact: true }),
  });
  const first = roots.nth(0);
  const second = roots.nth(1);
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(roots).toHaveCount(2);
  await page.mouse.move(0, 0);
  const idle = await first.evaluate((element) => getComputedStyle(element).backgroundColor);
  await first.getByRole("button", { name: /^1 reply/ }).click();
  await page.mouse.move(0, 0);
  await expect(thread.getByText("I’ll review the first draft.", { exact: true })).toBeVisible();
  await expect(first).not.toHaveCSS("background-color", idle);
  await expect(second).toHaveCSS("background-color", idle);
  await second.getByRole("button", { name: /^1 reply/ }).click();
  await page.mouse.move(0, 0);
  await expect(thread.getByText("I’ll review the updated draft.", { exact: true })).toBeVisible();
  await expect(first).toHaveCSS("background-color", idle);
  await expect(second).not.toHaveCSS("background-color", idle);
  if (capturingScreenshots) {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await captureScreenshot(page, `thread-highlight-${theme}`, { fullPage: false });
    }
  }
  await thread.getByRole("button", { name: "Close thread", exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(thread).toHaveCount(0);
  await expect(first).toHaveCSS("background-color", idle);
  await expect(second).toHaveCSS("background-color", idle);
});
