import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError } from "../../../errors";
import { ActorRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { notificationWorkspacePreferences } from "../../notifications/preferences/preferences.schema";
import { notifications } from "../../notifications/schema";
import { messagingMessages, messagingParticipants } from "../schema";
import { createMessagingRepository, createMessagingService } from "../service";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const reads = (userId = "bob", organizationId = f.orgA) =>
  createMessagingService(f.db, { userId, organizationId });
const mark = (conversationId: string, messageId: string) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
      conversationId,
      messageId,
    ),
  );
const unread = (
  conversationId: string,
  unreadCount: number,
  firstUnreadMessageId: string,
  badgeCount = unreadCount,
) => ({
  conversationId,
  unreadCount,
  mentionCount: 0,
  badgeCount,
  firstUnreadMessageId,
  unreadReplyThreadIds: [],
});

test("read positions persist, exclude own messages, and never move backwards", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = await alice.sendMessage(conversation.id, "first");
  await f.messaging("bob").sendMessage(conversation.id, "own");
  const last = await alice.sendMessage(conversation.id, "last");
  expect(await reads().unreadCounts()).toEqual([unread(conversation.id, 2, first.id)]);
  await mark(conversation.id, last.id);
  await mark(conversation.id, first.id);
  expect(await reads().unreadCounts()).toEqual([]);
  const next = await alice.sendMessage(conversation.id, "new");
  expect(await reads().unreadCounts()).toEqual([unread(conversation.id, 1, next.id)]);
});

test("one conversation's unread row matches the full read and visits only that conversation", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const busy = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const quiet = await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const done = await alice.createConversation({ kind: "channel", name: "Done" });
  await f.messaging("bob").joinConversation(done.id);
  const root = await alice.sendMessage(busy.id, "root");
  await f.db.insert(messagingMessages).values(
    Array.from({ length: 2000 }, (_, index) => ({
      authorOrganizationId: f.orgA,
      conversationId: busy.id,
      authorActorEntityId: f.alice,
      body: `Backlog ${index}`,
      threadId: index % 2 ? root.id : null,
    })),
  );
  const own = await f.messaging("bob").sendMessage(quiet.id, "my topic");
  await alice.sendMessage(quiet.id, `@[person:${f.bob}] look`);
  await alice.sendMessage(quiet.id, "a reply", own.id);
  await mark(done.id, (await alice.sendMessage(done.id, "read")).id);
  await f.db.execute(sql`analyze ${messagingMessages}`);
  const scope = { userId: "bob", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, scope);
  const measure = async (conversationId?: string) => {
    const recorded = recordQueries();
    const rows = await createMessagingRepository(recorded.db, scope, resolved).unreadCounts(
      conversationId,
    );
    expect(recorded.queries).toHaveLength(2);
    let visited = 0;
    for (const [index, query] of recorded.queries.entries())
      // The candidate messages, not the follow check of a thread, which the planner may scan
      // whole on a table this small.
      visited += rowsVisited(
        await explainAnalyze(query, recorded.parameters[index]!),
        (node) =>
          node["Relation Name"] === "messaging_messages" && node.Alias !== "followed_in_thread",
      );
    return { rows, visited };
  };
  const full = await measure();
  expect(full.rows.map((row) => row.conversationId).toSorted()).toEqual(
    [busy.id, quiet.id].toSorted(),
  );
  const one = await measure(quiet.id);
  expect(one.rows).toEqual(full.rows.filter((row) => row.conversationId === quiet.id));
  console.log(JSON.stringify({ unreadVisited: { full: full.visited, one: one.visited } }));
  expect(full.visited).toBeGreaterThan(2000);
  expect(one.visited).toBeLessThan(100);
  expect(await reads().unreadCounts(busy.id)).toEqual(
    full.rows.filter((row) => row.conversationId === busy.id),
  );
  expect(await reads().unreadCounts(done.id)).toEqual([]);
  expect(await reads("outsider", f.orgB).unreadCounts(busy.id)).toEqual([]);
});

test("each reader's first unread message follows their own read position and skips their own messages", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const fromAlice = await alice.sendMessage(channel.id, "from Alice");
  const fromBob = await bob.sendMessage(channel.id, "from Bob");
  const later = await alice.sendMessage(channel.id, "later from Alice");
  expect(await reads("bob").unreadCounts()).toEqual([unread(channel.id, 2, fromAlice.id, 0)]);
  expect(await reads("alice").unreadCounts()).toEqual([unread(channel.id, 1, fromBob.id, 0)]);
  await mark(channel.id, fromAlice.id);
  expect(await reads("bob").unreadCounts()).toEqual([unread(channel.id, 1, later.id, 0)]);
  expect(await reads("alice").unreadCounts()).toEqual([unread(channel.id, 1, fromBob.id, 0)]);
});

test("unread thread replies count but are not the timeline's first unread message", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(conversation.id, "root");
  await mark(conversation.id, root.id);
  await alice.sendMessage(conversation.id, "reply", root.id);
  expect(await reads().unreadCounts()).toEqual([
    {
      conversationId: conversation.id,
      unreadCount: 1,
      mentionCount: 0,
      badgeCount: 1,
      firstUnreadMessageId: null,
      unreadReplyThreadIds: [root.id],
    },
  ]);
  const next = await alice.sendMessage(conversation.id, "next");
  expect(await reads().unreadCounts()).toEqual([
    { ...unread(conversation.id, 2, next.id), unreadReplyThreadIds: [root.id] },
  ]);
});

test("unread replies name their thread once per reply and skip read, own, and deleted replies", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const busy = await alice.sendMessage(channel.id, "busy root");
  const quiet = await alice.sendMessage(channel.id, "quiet root");
  const read = await alice.sendMessage(channel.id, "read reply", busy.id);
  await mark(channel.id, quiet.id);
  await mark(channel.id, read.id);
  await bob.sendMessage(channel.id, "own reply", busy.id);
  await alice.sendMessage(channel.id, "first unread", busy.id);
  const removed = await alice.sendMessage(channel.id, "deleted reply", quiet.id);
  await alice.deleteMessage(removed.id);
  await alice.sendMessage(channel.id, "second unread", busy.id);
  expect(await reads().unreadCounts()).toMatchObject([
    { unreadCount: 2, unreadReplyThreadIds: [busy.id, busy.id] },
  ]);
  expect(await reads("alice").unreadCounts()).toMatchObject([
    { unreadCount: 1, unreadReplyThreadIds: [busy.id] },
  ]);
});

test("mention counts include only the reader's unread mentions and follow edits and deletions", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const plain = await alice.sendMessage(channel.id, "plain");
  const mention = await alice.sendMessage(channel.id, `@[person:${f.bob}] look`);
  await alice.sendMessage(channel.id, `@[PERSON:${f.bob.toUpperCase()}] again`);
  await bob.sendMessage(channel.id, `@[person:${f.alice}] and @[person:${f.bob}] own`);
  const counts = await reads().unreadCounts();
  expect(counts).toEqual([
    {
      conversationId: channel.id,
      unreadCount: 3,
      mentionCount: 2,
      badgeCount: 2,
      firstUnreadMessageId: plain.id,
      unreadReplyThreadIds: [],
    },
  ]);
  expect(await reads("alice").unreadCounts()).toMatchObject([{ unreadCount: 1, mentionCount: 1 }]);
  await alice.editMessage(mention.id, "no mention now");
  expect(await reads().unreadCounts()).toMatchObject([{ unreadCount: 3, mentionCount: 1 }]);
  await mark(channel.id, mention.id);
  expect(await reads().unreadCounts()).toMatchObject([{ unreadCount: 1, mentionCount: 1 }]);
});

test("channel chatter below the reader's level bolds the channel without a number badge", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const question = await bob.sendMessage(channel.id, "question");
  await alice.sendMessage(channel.id, "chatter");
  await alice.sendMessage(channel.id, `@[person:${f.bob}] look`);
  await alice.sendMessage(channel.id, "answer in Bob's thread", question.id);
  const counts = async () => {
    const [row] = await reads().unreadCounts();
    return { unread: row?.unreadCount, mentions: row?.mentionCount, badge: row?.badgeCount };
  };
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 2 });
  await f.db
    .insert(notificationWorkspacePreferences)
    .values({ organizationId: f.orgA, userId: "bob", channels: "all" });
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 3 });
  await f.db
    .update(messagingParticipants)
    .set({ notificationLevel: "nothing" })
    .where(
      and(
        eq(messagingParticipants.conversationId, channel.id),
        eq(messagingParticipants.actorEntityId, f.bob),
      ),
    );
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 1 });
  const personalLevel = (notificationLevel: "mentions" | null) =>
    f.db
      .update(messagingParticipants)
      .set({ notificationLevel })
      .where(
        and(
          eq(messagingParticipants.conversationId, channel.id),
          eq(messagingParticipants.actorEntityId, f.bob),
        ),
      );
  await personalLevel("mentions");
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 2 });
  await f.db
    .update(notificationWorkspacePreferences)
    .set({ channels: "nothing" })
    .where(
      and(
        eq(notificationWorkspacePreferences.organizationId, f.orgA),
        eq(notificationWorkspacePreferences.userId, "bob"),
      ),
    );
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 2 });
  await personalLevel(null);
  expect(await counts()).toEqual({ unread: 3, mentions: 1, badge: 1 });
});

test.each(["dm", "group"] as const)(
  "%s messages keep their badges when the workspace channel preference is nothing",
  async (kind) => {
    await f.verifyEmails();
    await f.db
      .insert(notificationWorkspacePreferences)
      .values({ organizationId: f.orgA, userId: "bob", channels: "nothing" });
    const alice = f.messaging("alice");
    const conversation = await alice.createConversation({
      kind,
      emails: kind === "dm" ? ["bob@example.com"] : ["bob@example.com", "outside@example.com"],
    });
    const message = await alice.sendMessage(conversation.id, "not a channel");
    expect(await reads().unreadCounts()).toEqual([unread(conversation.id, 1, message.id)]);
  },
);

test("unread counts cover only conversations the Messages list shows, not task discussions", async () => {
  await f.verifyEmails();
  const alice = new ActorRepositories(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Demo" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "comment",
  });
  const discussion = await alice.tasks.ensureDiscussion(task.entityId);
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  await f.messaging("alice").sendMessage(discussion, "Discussion start");
  const bob = f.messaging("bob");
  await bob.sendMessage(discussion, `@[person:${f.alice}] Discussion reply`);
  const direct = await bob.sendMessage(dm.id, "Direct reply");
  expect((await f.messaging("alice").listMessages(discussion)).map((row) => row.body)).toEqual([
    "Discussion start",
    `@[person:${f.alice}] Discussion reply`,
  ]);
  expect(await reads("alice").unreadCounts()).toEqual([unread(dm.id, 1, direct.id)]);
});

test("unchanged and older read positions publish no refresh hints", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = await alice.sendMessage(conversation.id, "first");
  const last = await alice.sendMessage(conversation.id, "last");
  expect((await mark(conversation.id, last.id)).hints).toEqual([
    {
      audience: realtimeKeys.actor(f.orgA, f.bob),
      domain: "messaging",
      scope: "read",
      conversationId: conversation.id,
    },
    { audience: realtimeKeys.user("bob"), domain: "notifications" },
  ]);
  expect((await mark(conversation.id, last.id)).hints).toEqual([]);
  expect((await mark(conversation.id, first.id)).hints).toEqual([]);
  expect(await reads().unreadCounts()).toEqual([]);
});

test("a read reports whether it moved the position and cleared notices, so readers refresh only then", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = await alice.sendMessage(conversation.id, "first");
  const last = await alice.sendMessage(conversation.id, "last");
  expect((await mark(conversation.id, last.id)).result).toEqual({
    read: true,
    moved: true,
    cleared: true,
  });
  const unchanged = { read: true, moved: false, cleared: false };
  expect((await mark(conversation.id, last.id)).result).toEqual(unchanged);
  expect((await mark(conversation.id, first.id)).result).toEqual(unchanged);
});

test("reading a conversation clears its message notifications through the read message only", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const other = await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const seen = await alice.sendMessage(conversation.id, "seen");
  const mention = await alice.sendMessage(conversation.id, `@[person:${f.bob}] seen too`);
  const later = await alice.sendMessage(conversation.id, "arrives after the read");
  const elsewhere = await alice.sendMessage(other.id, "another conversation");
  const unreadNotices = async () =>
    new Set(
      (
        await f.db
          .select({ messageId: notifications.messageId, readAt: notifications.readAt })
          .from(notifications)
          .where(eq(notifications.recipientActorEntityId, f.bob))
      )
        .filter((row) => row.readAt === null)
        .map((row) => row.messageId),
    );
  await mark(conversation.id, mention.id);
  expect(await unreadNotices()).toEqual(new Set([later.id, elsewhere.id]));
  await f.db
    .update(notifications)
    .set({ readAt: null })
    .where(eq(notifications.messageId, seen.id));
  await mark(conversation.id, mention.id);
  expect(await unreadNotices()).toEqual(new Set([later.id, elsewhere.id]));
});

test("a message at the read position's time counts when it sorts after the read message", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const sent = [
    await alice.sendMessage(conversation.id, "one"),
    await alice.sendMessage(conversation.id, "two"),
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  const at = new Date("2026-01-01T00:00:00Z");
  await f.db
    .update(messagingMessages)
    .set({ createdAt: at })
    .where(eq(messagingMessages.conversationId, conversation.id));
  await mark(conversation.id, sent[0]!.id);
  expect(await reads().unreadCounts()).toEqual([unread(conversation.id, 1, sent[1]!.id)]);
});

test("unread counts and read mutations enforce conversation and organization access", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const privateChat = await alice.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const hidden = await alice.sendMessage(privateChat.id, "hidden");
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await rejection(mark(privateChat.id, hidden.id))).toBeInstanceOf(AccessDeniedError);
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const visible = await alice.sendMessage(dm.id, "visible");
  expect(await rejection(mark(dm.id, hidden.id))).toBeInstanceOf(AccessDeniedError);
  expect(await reads("outsider", f.orgB).unreadCounts()).toEqual([]);
  await mark(dm.id, visible.id);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.actorEntityId, f.bob));
  expect(await reads().unreadCounts()).toEqual([]);
  expect(await rejection(mark(dm.id, visible.id))).toBeInstanceOf(AccessDeniedError);
});
