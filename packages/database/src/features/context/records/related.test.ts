import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { messagingMessages } from "../../messaging/schema";
import { expect, test } from "bun:test";
import { inArray } from "drizzle-orm";

const f = setupDatabase();

/** Each related message once, as `[messageId, purpose]`, sorted by message ID. */
const relations = (items: { messageId: string; purpose: string }[]) =>
  items.map((item) => [item.messageId, item.purpose]).toSorted(([a], [b]) => a!.localeCompare(b!));

test("a project lists a message once: its task discussion wins over its references, and pages do not repeat it", async () => {
  const { project, repos, chat, conversation } = await contextConversation(f);
  const drafting = await repos.tasks.create({ projectEntityId: project.entityId, title: "Draft" });
  const review = await repos.tasks.create({ projectEntityId: project.entityId, title: "Review" });
  const discussion = await repos.tasks.ensureDiscussion(drafting.entityId);
  const inDiscussion = await f
    .messaging("alice")
    .sendMessage(discussion, `Waiting for @[task:${review.entityId}]`);
  const inChannel = await chat.sendMessage(
    conversation.id,
    `@[task:${drafting.entityId}] and @[task:${review.entityId}]`,
  );
  await f.context().attach(inChannel.id, project.entityId);
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date("2026-12-01T00:00:00.123Z") })
    .where(inArray(messagingMessages.id, [inDiscussion.id, inChannel.id]));

  const expected = relations([
    { messageId: inDiscussion.id, purpose: "discussion" },
    { messageId: inChannel.id, purpose: "association" },
  ]);
  expect(relations((await f.context().related(project.entityId)).messages!.items)).toEqual(
    expected,
  );
  const first = (await f.context().related(project.entityId, { group: "messages", limit: 1 }))
    .messages!;
  const second = (
    await f.context().related(project.entityId, {
      group: "messages",
      limit: 1,
      cursor: first.nextCursor!,
    })
  ).messages!;
  expect(second.nextCursor).toBeNull();
  expect(relations([...first.items, ...second.items])).toEqual(expected);
  const ordered = [inDiscussion.id, inChannel.id].toSorted((a, b) => b.localeCompare(a));
  expect(first.items.map((item) => item.messageId)).toEqual(ordered.slice(0, 1));
  expect(second.items.map((item) => item.messageId)).toEqual(ordered.slice(1));
});

test("a task lists a reference from another task's discussion, and its own discussion message once", async () => {
  const { project, repos } = await contextConversation(f);
  const drafting = await repos.tasks.create({ projectEntityId: project.entityId, title: "Draft" });
  const review = await repos.tasks.create({ projectEntityId: project.entityId, title: "Review" });
  const discussion = await repos.tasks.ensureDiscussion(drafting.entityId);
  const message = await f
    .messaging("alice")
    .sendMessage(
      discussion,
      `Waiting for @[task:${review.entityId}], see @[task:${drafting.entityId}]`,
    );

  expect((await f.context().related(review.entityId)).messages!.items).toMatchObject([
    { messageId: message.id, conversationId: discussion, purpose: "mention" },
  ]);
  expect(relations((await f.context().related(drafting.entityId)).messages!.items)).toEqual([
    [message.id, "discussion"],
  ]);
  await repos.tasks.update(drafting.entityId, { title: "Renamed draft" });
  expect((await f.context().related(review.entityId)).messages!.items[0]).toMatchObject({
    conversationName: "Renamed draft",
    discussionType: "task",
  });
});
