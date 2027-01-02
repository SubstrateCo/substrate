import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { createMessagingService } from "../service";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("readers outside the private source keep their own destination read boundary", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const source = await alice.createConversation({ kind: "channel", name: "Drafts", private: true });
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const old = await alice.sendMessage(source.id, "Earlier draft");
  const seen = await alice.sendMessage(dm.id, "Read through here");
  await bob.markRead(dm.id, seen.id);
  const recent = await alice.sendMessage(source.id, "Recent draft");
  expect(await bob.unreadMessageIds()).toEqual([]);
  await alice.moveThread(old.id, dm.id);
  await alice.moveThread(recent.id, dm.id);
  expect(await bob.unreadMessageIds()).toEqual([recent.id]);
});

test("moving a DM through two channel threads and back keeps only the unseen reply unread", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "Read DM");
  const seen = await alice.sendMessage(dm.id, "Read reply", root.id);
  await bob.markRead(dm.id, root.id);
  await bob.markRead(dm.id, seen.id);
  const pending = await alice.sendMessage(dm.id, "Still unread", root.id);
  let moving = root.id;
  for (const name of ["Engineering", "Marketing"]) {
    const channel = await alice.createConversation({ kind: "channel", name });
    await bob.joinConversation(channel.id);
    const target = await bob.sendMessage(channel.id, "Destination");
    await alice.moveThread(moving, channel.id, target.id);
    expect(await bob.unreadMessageIds()).toEqual([pending.id]);
    expect(await bob.unreadCounts()).toMatchObject([
      { conversationId: channel.id, badgeCount: 1, unreadReplyThreadIds: [target.id] },
    ]);
    moving = target.id;
  }
  await alice.moveThread(moving, dm.id);
  expect(await bob.unreadMessageIds()).toEqual([pending.id]);
  await bob.markRead(dm.id, pending.id);
  expect(await bob.unreadCounts()).toEqual([]);
});

test("reports moved from eight agent DMs to one channel keep independent read states", async () => {
  const owner = f.messaging("alice");
  const channel = await owner.createConversation({ kind: "channel", name: "Reports" });
  const target = await owner.sendMessage(channel.id, "Summary");
  const pending = new Set<string>();
  for (let i = 0; i < 8; i++) {
    const { agentIdentity, dm } = await agentWorkFixture(f, `Research ${i}`);
    const agent = createMessagingService(f.db, agentIdentity);
    const report = await agent.sendMessage(dm.id, "Report");
    if (i % 2 === 0) await owner.markRead(dm.id, report.id);
    else pending.add(report.id);
    await owner.moveThread(report.id, channel.id, target.id);
  }
  expect(new Set(await owner.unreadMessageIds())).toEqual(pending);
  expect(await owner.unreadCounts()).toMatchObject([
    { conversationId: channel.id, unreadCount: 4, badgeCount: 4 },
  ]);
});

test("moving a read thread into a DM preserves earlier unread messages and unread replies", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const earlier = await alice.sendMessage(dm.id, "Still unread");
  const root = await alice.sendMessage(channel.id, "Plan");
  const reply = await alice.sendMessage(channel.id, `@[person:${f.bob}] Review?`, root.id);
  await bob.markRead(channel.id, root.id);
  await bob.markRead(channel.id, reply.id);
  const latest = await alice.sendMessage(channel.id, "Update", root.id);

  await alice.moveThread(root.id, dm.id);

  expect(new Set(await bob.unreadMessageIds())).toEqual(new Set([earlier.id, latest.id]));
  expect(await bob.unreadCounts()).toMatchObject([
    {
      conversationId: dm.id,
      unreadCount: 2,
      firstUnreadMessageId: earlier.id,
      unreadReplyThreadIds: [root.id],
    },
  ]);
});

test("merging a read thread keeps its root and replies read without reading the target", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const target = await alice.sendMessage(dm.id, "Target");
  const pending = await alice.sendMessage(dm.id, "Unread reply", target.id);
  const source = await alice.sendMessage(dm.id, "Source");
  const reply = await alice.sendMessage(dm.id, "Read reply", source.id);
  await bob.markRead(dm.id, source.id);
  await bob.markRead(dm.id, reply.id);

  await alice.moveThread(source.id, dm.id, target.id);

  expect(await bob.unreadMessageIds()).toEqual([pending.id]);
  await bob.markRead(dm.id, pending.id);
  expect(await bob.unreadCounts()).toEqual([]);
});

test("promoting an unread reply behind the timeline read position keeps it unread until read", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "Plan");
  const reply = await alice.sendMessage(dm.id, "Unread", root.id);
  const latest = await alice.sendMessage(dm.id, "Latest");
  await bob.markRead(dm.id, latest.id);

  await alice.moveThread(reply.id, dm.id);

  expect(await bob.unreadMessageIds()).toEqual([reply.id]);
  expect(await bob.unreadCounts()).toMatchObject([
    { firstUnreadMessageId: reply.id, unreadReplyThreadIds: [] },
  ]);
  const read = await bob.markRead(dm.id, reply.id);
  // Without realtime, this flag is the client's only signal to refresh unread counts.
  expect(read.moved).toBe(true);
  expect(await bob.unreadMessageIds()).toEqual([]);
  expect((await bob.markRead(dm.id, reply.id)).moved).toBe(false);
});

test("an unread reply stays unread across two transfers into threads already read past it", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const source = await alice.sendMessage(dm.id, "Source");
  const first = await alice.sendMessage(dm.id, "First");
  const second = await alice.sendMessage(dm.id, "Second");
  await bob.markRead(dm.id, second.id);
  const pending = await alice.sendMessage(dm.id, "Unread", source.id);
  for (const target of [first, second]) {
    const latest = await alice.sendMessage(dm.id, "Read", target.id);
    await bob.markRead(dm.id, latest.id);
    await alice.moveThread(pending.id, dm.id, target.id);
    expect(await bob.unreadMessageIds()).toEqual([pending.id]);
    expect(await bob.unreadCounts()).toMatchObject([
      { unreadCount: 1, unreadReplyThreadIds: [target.id] },
    ]);
  }
  await bob.markRead(dm.id, pending.id);
  expect(await bob.unreadCounts()).toEqual([]);
});

test("an agent starting a thread from timeline messages preserves the reader's boundary", async () => {
  const { alice, bob, call, dm } = await mcpFixture(f);
  const chat = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(chat.id, "Plan");
  const seen = await alice.sendMessage(chat.id, "Already read");
  await bob.markRead(chat.id, seen.id);
  const pending = await alice.sendMessage(chat.id, "Unread");

  await call(
    "move_messages",
    {
      requestId: crypto.randomUUID(),
      messageIds: [root.id, seen.id, pending.id],
      to: "new_thread",
    },
    dmTurn(dm.id, "unattended"),
  );

  expect(await bob.unreadMessageIds()).toEqual([pending.id]);
  expect(await bob.unreadCounts()).toMatchObject([
    { conversationId: chat.id, firstUnreadMessageId: null, unreadReplyThreadIds: [root.id] },
  ]);
});
