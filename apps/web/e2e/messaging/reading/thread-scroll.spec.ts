import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

for (const width of [1440, 390]) {
  test(`thread root scrolls with replies at ${width}px`, async ({ actors, client }) => {
    const channel = await conversation(actors.sender, [actors.member.email]);
    const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "Scrollable thread root",
    });
    for (let index = 0; index < 25; index++)
      await post(actors.sender, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: `Thread reply ${index}`,
      });
    const viewer = await client(actors.sender);
    await viewer.page.setViewportSize({ width, height: 900 });
    await visit(viewer, channel.id, "/messages", { messageId: root.id, threadId: root.id });
    const thread = viewer.page.getByRole("complementary", { name: "Thread", exact: true });
    const log = thread.getByRole("log", { name: "Messages", exact: true });
    const first = thread.getByRole("article").filter({ hasText: "Scrollable thread root" });
    await expect(log.getByText("Thread reply 24", { exact: true })).toBeInViewport();
    await expect(first).not.toBeInViewport();
    await log.evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect(first).toBeInViewport();
    await log.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(first).not.toBeInViewport();
    await expect(log.getByText("Thread reply 24", { exact: true })).toBeInViewport();
    await expect(
      thread.getByRole("textbox", { name: "Reply in thread", exact: true }),
    ).toBeInViewport();
  });
}
