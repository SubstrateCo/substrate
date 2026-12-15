import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

for (const target of ["root", "reply"] as const)
  test(`an open thread linked to its ${target} follows repeated moves without freezing`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(30_000);
    const source = await conversation(actors.sender, [actors.member.email]);
    const destination = await post<{ id: string }>(actors.sender, "messaging/conversations", {
      kind: "dm",
      emails: [actors.member.email],
    });
    await post(actors.sender, "messaging/messages", {
      conversationId: source.id,
      body: "Message staying in the source",
    });
    const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
      conversationId: source.id,
      body: "Thread moving to another channel",
    });
    const reply = await post<{ id: string }>(actors.member, "messaging/messages", {
      conversationId: source.id,
      threadId: root.id,
      body: "Reply that must follow the thread",
    });
    const user = await client(actors.member);
    const errors: string[] = [];
    user.page.on("pageerror", (error) => errors.push(error.message));
    const messageId = target === "root" ? root.id : reply.id;
    await visit(user, source.id, "/messages", { messageId });
    const thread = user.page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(
      thread.getByText("Reply that must follow the thread", { exact: true }),
    ).toBeVisible();
    for (const channel of [destination, source, destination]) {
      const moved = await actors.sender.request.post("/api/v1/messaging/messages/move", {
        data: {
          organizationId: actors.sender.organizationId,
          messageId: root.id,
          conversationId: channel.id,
        },
      });
      expect(moved.ok()).toBe(true);
      await expect(user.page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
      await expect(user.page).toHaveURL(new RegExp(`messageId=${messageId}`));
      await expect(
        thread.getByText("Reply that must follow the thread", { exact: true }),
      ).toBeVisible();
    }
    const editor = thread.getByRole("textbox", { name: "Reply in thread", exact: true });
    await editor.fill("Still usable after repeated moves");
    await editor.press("Enter");
    await expect(
      thread.getByRole("article").getByText("Still usable after repeated moves", { exact: true }),
    ).toBeVisible();
    await visit(user, source.id, "/messages", { messageId });
    await expect(user.page).toHaveURL(new RegExp(`conversationId=${destination.id}`));
    await expect(
      thread.getByRole("article").getByText("Still usable after repeated moves", { exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
