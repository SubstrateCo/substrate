import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { messagingMessages } from "../../../schema";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { mcpMessagingQueries } from "./messaging";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const since = "2026-01-02T00:00:00Z";
const until = "2026-01-03T00:00:00Z";
const ids = (page: { items: { id: string }[] }) => page.items.map((item) => item.id);

function queries(userId = "alice") {
  return mcpMessagingQueries(
    new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: userId === "alice" ? f.alice : f.bob,
    }),
    { userId, organizationId: f.orgA },
  );
}

test("conversation filters select open or settled roots and deleted placeholders before paging", async () => {
  const { chat, conversation, root } = await contextConversation(f);
  const settled = await chat.sendMessage(conversation.id, "Resolved");
  const deleted = await chat.sendMessage(conversation.id, "Removed secret");
  await f.db
    .update(messagingMessages)
    .set({ settledAt: new Date(), settledByActorEntityId: f.alice })
    .where(eq(messagingMessages.id, settled.id));
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, deleted.id));
  const input = { conversationId: conversation.id, limit: 1, settled: false, deleted: false };
  const open = await queries().readConversation(input);
  expect(ids(open)).toEqual([root.id]);
  expect(open.nextCursor).toBeNull();
  expect(ids(await queries().readConversation({ ...input, settled: true }))).toEqual([settled.id]);
  const removed = await queries().readConversation({ ...input, deleted: true });
  expect(removed.items).toMatchObject([{ id: deleted.id, text: "Message deleted" }]);
  expect(
    ids(await queries().readConversation({ conversationId: conversation.id, limit: 10 })),
  ).toHaveLength(3);
  expect(await rejection(queries("bob").readConversation(input))).toBeInstanceOf(AccessDeniedError);
});

test("conversation windows keep older open roots with replies inside the time range", async () => {
  const { conversation, root, reply } = await contextConversation(f);
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
    .where(eq(messagingMessages.id, root.id));
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date(since) })
    .where(eq(messagingMessages.id, reply.id));
  const page = await queries().readConversation({
    conversationId: conversation.id,
    since,
    until,
    settled: false,
    deleted: false,
    limit: 1,
  });
  expect(page.items).toMatchObject([{ id: root.id, includedBecause: "thread_activity" }]);
  expect(page.nextCursor).toBeNull();
});

test("thread reply filters bound returned work to matching replies, keep the root, and page without gaps", async () => {
  const { chat, conversation, root, reply } = await contextConversation(f);
  const second = await chat.sendMessage(conversation.id, "Second in range", root.id);
  const deleted = await chat.sendMessage(conversation.id, "Removed secret", root.id);
  const end = await chat.sendMessage(conversation.id, "At exclusive end", root.id);
  for (const [messageId, at] of [
    [root.id, "2026-01-01T00:00:00Z"],
    [reply.id, since],
    [second.id, "2026-01-02T01:00:00Z"],
    [deleted.id, "2026-01-02T02:00:00Z"],
    [end.id, until],
  ] as const)
    await f.db
      .update(messagingMessages)
      .set({ createdAt: new Date(at) })
      .where(eq(messagingMessages.id, messageId));
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, deleted.id));
  const input = { messageId: reply.id, since, until, deleted: false, limit: 1 };
  const first = await queries().readThread(input);
  expect(first.root.id).toBe(root.id);
  expect(ids(first.replies)).toEqual([reply.id]);
  expect(first.replies.nextCursor).not.toBeNull();
  const next = await queries().readThread({ ...input, cursor: first.replies.nextCursor! });
  expect(ids(next.replies)).toEqual([second.id]);
  expect(next.replies.nextCursor).toBeNull();
  const removed = await queries().readThread({ ...input, deleted: true });
  expect(removed.replies.items).toMatchObject([{ id: deleted.id, body: "Message deleted" }]);
  expect(removed.replies.nextCursor).toBeNull();
  expect(await rejection(queries("bob").readThread(input))).toBeInstanceOf(AccessDeniedError);
});
