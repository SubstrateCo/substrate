import { commit } from "../../../core/effects";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { notifications } from "../../notifications/schema";
import { messagingConversations, messagingMessages, messagingParticipants } from "../schema";
import { createMessagingRepository, createMessagingService } from "../service";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
import { expect, test } from "bun:test";
import { and, eq, isNull, sql } from "drizzle-orm";

const f = setupDatabase();
const reads = () => createMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
const mark = (
  conversationId: string,
  messageId: string,
  options?: { threadId?: string; viewing?: boolean },
) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
      conversationId,
      messageId,
      options,
    ),
  );
const unreadNotices = async () =>
  new Set(
    (
      await f.db
        .select({ messageId: notifications.messageId })
        .from(notifications)
        .where(and(eq(notifications.recipientActorEntityId, f.bob), isNull(notifications.readAt)))
    ).map((row) => row.messageId),
  );

test("the timeline and each thread are read separately, with their notices", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = await alice.sendMessage(dm.id, "first topic");
  const second = await alice.sendMessage(dm.id, "second topic");
  const firstReply = await alice.sendMessage(dm.id, "on the first", first.id);
  const secondReply = await alice.sendMessage(dm.id, "on the second", second.id);
  const latest = await alice.sendMessage(dm.id, "latest");
  await mark(dm.id, latest.id);
  expect(await reads().unreadCounts()).toEqual([
    {
      conversationId: dm.id,
      unreadCount: 2,
      mentionCount: 0,
      badgeCount: 2,
      firstUnreadMessageId: null,
      unreadReplyThreadIds: [first.id, second.id],
    },
  ]);
  expect(await unreadNotices()).toEqual(new Set([firstReply.id, secondReply.id]));
  expect(new Set(await reads().unreadMessageIds())).toEqual(
    new Set([firstReply.id, secondReply.id]),
  );
  await mark(dm.id, firstReply.id);
  expect(await reads().unreadCounts()).toMatchObject([
    { unreadCount: 1, unreadReplyThreadIds: [second.id] },
  ]);
  expect(await unreadNotices()).toEqual(new Set([secondReply.id]));
  expect(await reads().unreadMessageIds()).toEqual([secondReply.id]);
  await mark(dm.id, second.id, { threadId: second.id });
  expect(await reads().unreadCounts()).toMatchObject([{ unreadReplyThreadIds: [second.id] }]);
  expect(await rejection(mark(dm.id, firstReply.id, { threadId: second.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await mark(dm.id, secondReply.id);
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await unreadNotices()).toEqual(new Set());
  expect(await reads().unreadMessageIds()).toEqual([]);
});

test("outside direct messages, replies count only in threads the reader follows", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await f.messaging("bob").joinConversation(channel.id);
  const root = await alice.sendMessage(channel.id, "plan");
  await mark(channel.id, root.id);
  const detail = await alice.sendMessage(channel.id, "a detail", root.id);
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await reads().unreadMessageIds()).toEqual([]);
  const mention = await alice.sendMessage(channel.id, `@[person:${f.bob}] thoughts?`, root.id);
  expect(await reads().unreadCounts()).toEqual([
    {
      conversationId: channel.id,
      unreadCount: 2,
      mentionCount: 1,
      badgeCount: 2,
      firstUnreadMessageId: null,
      unreadReplyThreadIds: [root.id, root.id],
    },
  ]);
  expect(new Set(await reads().unreadMessageIds())).toEqual(new Set([detail.id, mention.id]));
  await mark(channel.id, mention.id);
  const own = await f.messaging("bob").sendMessage(channel.id, "my question");
  const answer = await alice.sendMessage(channel.id, "an answer", own.id);
  expect(await reads().unreadCounts()).toMatchObject([
    { unreadCount: 1, unreadReplyThreadIds: [own.id] },
  ]);
  expect(await reads().unreadMessageIds()).toEqual([answer.id]);
});

test("unread replies check whether the reader follows each thread once, not once per reply", async () => {
  // DELETE leaves large message indexes from earlier workloads. Start with an empty heap
  // and matching indexes so both measurements reflect this thread fixture.
  await f.db.execute(sql`VACUUM FULL ${messagingMessages}`);
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Busy" });
  await f.messaging("bob").joinConversation(channel.id);
  const busy = await alice.sendMessage(channel.id, "a busy thread");
  const own = await f.messaging("bob").sendMessage(channel.id, "my question");
  await mark(channel.id, own.id);
  const answer = await alice.sendMessage(channel.id, "an answer", own.id);
  // Stale join estimates can hide a full scan for root settlement on the small fixture.
  await f.db.execute(sql`ANALYZE ${messagingConversations}, ${messagingParticipants},
    ${messagingReadPositions}, ${messagingThreadReadPositions}`);
  const replies = (count: number) =>
    f.db.insert(messagingMessages).values(
      Array.from({ length: count }, (_, index) => ({
        authorOrganizationId: f.orgA,
        conversationId: channel.id,
        authorActorEntityId: f.alice,
        body: `Reply ${index}`,
        threadId: busy.id,
      })),
    );
  const measure = async (replyCount: number) => {
    await f.db.execute(sql`vacuum analyze ${messagingMessages}`);
    const scope = { userId: "bob", organizationId: f.orgA };
    const recorded = recordQueries();
    const reader = createMessagingRepository(
      recorded.db,
      scope,
      await workspaceContext(f.db, scope),
    );
    const [counts, ids] = [await reader.unreadCounts(), await reader.unreadMessageIds()];
    let visited = 0;
    let probes = 0;
    for (const [index, query] of recorded.queries.entries()) {
      const plan = await explainAnalyze(query, recorded.parameters[index]!);
      for (const node of planNodes(plan))
        if (node.Alias === "followed_in_thread") probes += node["Actual Loops"];
      visited += rowsVisited(plan, (node) => node["Relation Name"] === "messaging_messages");
    }
    // Each of the two reads checks two candidate threads, regardless of reply count.
    expect(probes).toBe(4);
    // Allow each read one pass over replies and one per candidate, plus fixed root lookups.
    expect(visited).toBeLessThan(6 * replyCount + 50);
    return { counts, ids };
  };
  await replies(100);
  const small = await measure(100);
  await replies(400);
  const large = await measure(500);
  for (const { counts, ids } of [small, large]) {
    expect(counts).toEqual([
      {
        conversationId: channel.id,
        unreadCount: 1,
        mentionCount: 0,
        badgeCount: 1,
        firstUnreadMessageId: null,
        unreadReplyThreadIds: [own.id],
      },
    ]);
    expect(ids).toEqual([answer.id]);
  }
});

const follow = (conversationId: string, threadId: string, following: boolean) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, {
      userId: "bob",
      organizationId: f.orgA,
    }).setThreadFollowing(conversationId, threadId, following),
  );

test.each(["dm", "channel"] as const)(
  "settled %s roots and replies stay out of unread counts except explicit mentions",
  async (kind) => {
    await f.verifyEmails();
    const alice = f.messaging("alice");
    const dm = await alice.createConversation({ kind, name: "Quiet", emails: ["bob@example.com"] });
    const root = await alice.sendMessage(dm.id, "Done");
    await follow(dm.id, root.id, true);
    await alice.sendMessage(dm.id, "Earlier detail", root.id);
    await alice.settleMessage(root.id);
    await alice.sendMessage(dm.id, "Routine follow-up", root.id);
    expect(await reads().unreadCounts()).toEqual([]);
    expect(await reads().unreadMessageIds()).toEqual([]);

    const mention = await alice.sendMessage(dm.id, `@[person:${f.bob}] please check`, root.id);
    expect(await reads().unreadCounts()).toEqual([
      {
        conversationId: dm.id,
        unreadCount: 1,
        mentionCount: 1,
        badgeCount: 1,
        firstUnreadMessageId: null,
        unreadReplyThreadIds: [root.id],
      },
    ]);
    expect(await reads().unreadMessageIds()).toEqual([mention.id]);
    await mark(dm.id, mention.id);
    expect(await reads().unreadCounts()).toEqual([]);
    await alice.reopenMessage(root.id);
    await mark(dm.id, root.id);
    const reply = await alice.sendMessage(dm.id, "Reopened", root.id);
    expect(await reads().unreadMessageIds()).toEqual([reply.id]);
  },
);

test("an explicit unfollow keeps replies out of unread after the reader writes again; direct mentions still count", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const root = await alice.sendMessage(channel.id, "plan");
  await bob.sendMessage(channel.id, "my view", root.id);
  await mark(channel.id, root.id);
  expect(await reads().threadFollowing(channel.id, root.id)).toEqual({
    following: true,
    explicit: false,
  });
  await follow(channel.id, root.id, false);
  expect(await reads().threadFollowing(channel.id, root.id)).toEqual({
    following: false,
    explicit: true,
  });
  await alice.sendMessage(channel.id, "a detail", root.id);
  await bob.sendMessage(channel.id, "one more thing", root.id);
  await alice.sendMessage(channel.id, "another detail", root.id);
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await reads().threadFollowing(channel.id, root.id)).toMatchObject({ following: false });
  const mention = await alice.sendMessage(channel.id, `@[person:${f.bob}] decide?`, root.id);
  expect(await reads().unreadCounts()).toEqual([
    {
      conversationId: channel.id,
      unreadCount: 1,
      mentionCount: 1,
      badgeCount: 1,
      firstUnreadMessageId: null,
      unreadReplyThreadIds: [root.id],
    },
  ]);
  expect(await reads().unreadMessageIds()).toEqual([mention.id]);
});

test("an explicit follow counts replies of a thread the reader never wrote in", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await f.messaging("bob").joinConversation(channel.id);
  const root = await alice.sendMessage(channel.id, "plan");
  await mark(channel.id, root.id);
  expect(await reads().threadFollowing(channel.id, root.id)).toEqual({
    following: false,
    explicit: false,
  });
  await follow(channel.id, root.id, true);
  const detail = await alice.sendMessage(channel.id, "a detail", root.id);
  expect(await reads().unreadCounts()).toEqual([
    {
      conversationId: channel.id,
      unreadCount: 1,
      mentionCount: 0,
      badgeCount: 1,
      firstUnreadMessageId: null,
      unreadReplyThreadIds: [root.id],
    },
  ]);
  expect(await reads().unreadMessageIds()).toEqual([detail.id]);
});

test("a direct message thread is followed until the reader unfollows it", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "topic");
  await mark(dm.id, root.id);
  const reply = await alice.sendMessage(dm.id, "detail", root.id);
  expect(await reads().threadFollowing(dm.id, root.id)).toEqual({
    following: true,
    explicit: false,
  });
  expect(await reads().unreadMessageIds()).toEqual([reply.id]);
  await follow(dm.id, root.id, false);
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await reads().unreadMessageIds()).toEqual([]);
});
