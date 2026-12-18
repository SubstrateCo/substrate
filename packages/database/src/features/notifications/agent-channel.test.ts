import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { notifications } from "./schema";
import { createFeedService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const feed = (userId: string, organizationId = f.orgA) =>
  createFeedService(f.db, { userId, organizationId });

async function channelFixture() {
  const agent = await ownedAgent(f);
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "agent-updates",
    private: true,
    emails: ["bob@example.com", "outside@example.com"],
  });
  await alice.addAgent(channel.id, agent.agentId);
  return { agent, alice, channel, writer: f.messaging("alice", f.orgA, agent.actorId) };
}

test("ordinary agent channel posts reach members' unread Inbox Updates without alerts or Focus items", async () => {
  const { channel, writer } = await channelFixture();
  const sent = await writer.sendMessage(channel.id, "The launch report is ready.");
  for (const [userId, organizationId] of [
    ["alice", f.orgA],
    ["bob", f.orgA],
    ["outsider", f.orgB],
  ] as const) {
    const service = feed(userId, organizationId);
    expect(await service.list()).toMatchObject([
      {
        messageId: sent.id,
        kind: "message",
        readAt: null,
        alert: false,
        actorName: "Research",
      },
    ]);
    expect(await service.hasUnread()).toBe(true);
    expect((await service.groups({ limit: 20, filter: "unread" })).items).toMatchObject([
      { groupKey: `thread:${sent.id}`, unreadCount: 1 },
    ]);
    expect((await service.groups({ limit: 20, filter: "unread", direct: true })).items).toEqual([]);
  }
  expect(
    (await f.messaging("bob").unreadCounts()).find((row) => row.conversationId === channel.id),
  ).toMatchObject({ unreadCount: 1, badgeCount: 0, firstUnreadMessageId: sent.id });
});

test("agent channel updates stay in Inbox when alerts are off, and All messages still permits alerts", async () => {
  const { channel, writer } = await channelFixture();
  const bob = await f.forSession("bob");
  await bob.notificationPreferences.updateConversation(channel.id, { level: "all" });
  const partner = await f.forSession("outsider", f.orgB);
  await partner.notificationPreferences.updateConversation(channel.id, { level: "nothing" });
  const sent = await writer.sendMessage(channel.id, "Ready for review.");
  expect((await feed("bob").list())[0]).toMatchObject({ messageId: sent.id, alert: true });
  expect((await feed("outsider", f.orgB).list())[0]).toMatchObject({
    messageId: sent.id,
    readAt: null,
    alert: false,
  });
  await bob.notificationPreferences.updateConversation(channel.id, {
    mutedUntil: new Date(Date.now() + 60_000).toISOString(),
  });
  const muted = await writer.sendMessage(channel.id, "Another update.");
  expect((await feed("bob").list())[0]).toMatchObject({ messageId: muted.id, alert: false });
});

test("agent-to-agent handoffs stay out of human Inbox, while person mentions retain priority", async () => {
  const { channel, writer, alice } = await channelFixture();
  const peer = await ownedAgent(f, "alice", "Editor");
  await alice.addAgent(channel.id, peer.agentId);
  const handoff = await writer.sendMessage(
    channel.id,
    `@[agent:${peer.actorId}] Review the report.`,
  );
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, handoff.id)),
  ).toEqual([]);
  const mixed = await writer.sendMessage(
    channel.id,
    `@[agent:${peer.actorId}] @[person:${f.bob}] Please review together.`,
  );
  expect((await feed("bob").list())[0]).toMatchObject({
    messageId: mixed.id,
    kind: "mention",
    alert: true,
  });
  expect((await feed("alice").list())[0]).toMatchObject({
    messageId: mixed.id,
    kind: "message",
    alert: false,
  });
});

test("departed channel members get no agent updates, and a live viewer gets an already-read update", async () => {
  const { channel, writer, alice } = await channelFixture();
  await f.messaging("bob").leaveConversation(channel.id);
  const prompt = await alice.sendMessage(channel.id, "Check the report.");
  await alice.markRead(channel.id, prompt.id, { viewing: true });
  const sent = await writer.sendMessage(channel.id, "The report is ready.");
  expect(await feed("bob").list()).toEqual([]);
  expect((await feed("alice").list())[0]).toMatchObject({
    messageId: sent.id,
    readAt: expect.any(Date),
  });
  expect(await feed("alice").hasUnread()).toBe(false);
});
