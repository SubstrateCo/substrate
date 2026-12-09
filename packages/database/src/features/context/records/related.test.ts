import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";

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
});
