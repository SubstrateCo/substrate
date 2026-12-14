import {
  actors,
  member,
  messagingConnections,
  messagingMessages,
  messagingParticipants,
  organizationBilling,
} from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recentShareChannels } from "./share-targets";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.verifyEmails();
});

async function sendAt(
  userId: string,
  organizationId: string,
  conversationId: string,
  time: number,
) {
  const message = await f.messaging(userId, organizationId).sendMessage(conversationId, "Recent");
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date(time) })
    .where(eq(messagingMessages.id, message.id));
  return message;
}

test("ranks unique channels across memberships by the person's own last send, not other people's activity", async () => {
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  const first = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Product", private: true });
  const second = await f
    .messaging("alice", f.orgB)
    .createConversation({ kind: "channel", name: "Product", private: true });
  await sendAt("alice", f.orgA, first.id, 10);
  await sendAt("alice", f.orgB, second.id, 20);
  await sendAt("alice", f.orgA, first.id, 30);
  await f.messaging("alice").addMembers(first.id, ["bob@example.com"]);
  await sendAt("bob", f.orgA, first.id, 40);
  expect(
    (await recentShareChannels(f.db, "alice")).map((row) => ({
      id: row.conversationId,
      workspace: row.organizationName,
      at: row.lastSentAt.getTime(),
    })),
  ).toEqual([
    { id: first.id, workspace: "A", at: 30 },
    { id: second.id, workspace: "B", at: 20 },
  ]);
  expect(await recentShareChannels(f.db, "outsider")).toEqual([]);
});

test("removing conversation access hides a previously used private channel even from a workspace admin", async () => {
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "Private",
    private: true,
    emails: ["alice@example.com"],
  });
  await sendAt("alice", f.orgA, channel.id, 10);
  expect(await recentShareChannels(f.db, "alice")).toHaveLength(1);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, channel.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
});

test("archived channels and deleted messages are not recent destinations", async () => {
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  const message = await sendAt("alice", f.orgA, channel.id, 10);
  await chat.setChannelArchived(channel.id, true);
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
  await chat.setChannelArchived(channel.id, false);
  await chat.deleteMessage(message.id);
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
});

test("membership removal, disabled actors and billing locks hide otherwise recent channels", async () => {
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Private" });
  await sendAt("alice", f.orgA, channel.id, 10);
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.alice));
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
  await f.db.update(actors).set({ disabledAt: null }).where(eq(actors.entityId, f.alice));
  await f.db
    .insert(organizationBilling)
    .values({ organizationId: f.orgA, trialEndsAt: new Date(0) });
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
  await f.db.delete(organizationBilling).where(eq(organizationBilling.organizationId, f.orgA));
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await recentShareChannels(f.db, "alice")).toEqual([]);
});

test("shared-channel recents use the sender's workspace and vanish when sharing is disconnected", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Partners",
    private: true,
    emails: ["outside@example.com"],
  });
  await sendAt("outsider", f.orgB, channel.id, 10);
  expect(await recentShareChannels(f.db, "outsider")).toMatchObject([
    {
      organizationId: f.orgB,
      organizationName: "B",
      conversationId: channel.id,
      name: "Partners",
      external: true,
    },
  ]);
  await f.db
    .update(messagingConnections)
    .set({ disconnectedAt: new Date() })
    .where(eq(messagingConnections.conversationId, channel.id));
  expect(await recentShareChannels(f.db, "outsider")).toEqual([]);
});

test("returns only the eight newest channels", async () => {
  const ids = [];
  for (let index = 0; index < 9; index++) {
    const channel = await f
      .messaging("alice")
      .createConversation({ kind: "channel", name: `Channel ${index}` });
    await sendAt("alice", f.orgA, channel.id, index + 1);
    ids.unshift(channel.id);
  }
  expect((await recentShareChannels(f.db, "alice")).map((row) => row.conversationId)).toEqual(
    ids.slice(0, 8),
  );
});
