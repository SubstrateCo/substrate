import { conversation, post, test, visit } from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect } from "@playwright/test";

test("thread root scrolls with replies at 1440px and 390px", async ({ actors, client }) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Scrollable thread root",
  });
  const replies = { conversationId: channel.id, threadId: root.id };
  await postAll(actors.sender, replies, numbered("Thread reply", 0, 24));
  await postAll(actors.sender, replies, ["Thread reply 24"]);
  for (const width of [1440, 390]) {
    await test.step(`at ${width}px`, async () => {
      // A new page per width, so no scroll position or thread state carries over.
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
});
