import {
  notificationGroupEventsInput,
  notificationGroupReadInput,
  type NotificationGroupKey,
} from "@substrate/contracts/context/notification-groups";
import { messagingLimits, reactionInput } from "@substrate/contracts/messaging/input";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../core/effects";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { notifications } from "./schema";
import { createFeedService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const feed = (userId: string, organizationId = f.orgA) =>
  createFeedService(f.db, { userId, organizationId });

test("persisted reaction keys round-trip through event and read contracts at the input limit", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "long-reactions",
    emails: ["bob@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(channel.id, "Ready?");
  const emojis = ["👍", "❤".repeat(33), "❤".repeat(messagingLimits.emoji)];
  for (const emoji of emojis) {
    const input = reactionInput.parse({ organizationId: f.orgA, messageId: message.id, emoji });
    await f.messaging("bob").toggleReaction(input.messageId, input.emoji);
  }
  const service = feed("alice");
  const groups = await service.groups({ limit: 20, filter: "unread", kinds: "reaction" });
  expect(groups.items).toHaveLength(emojis.length);
  for (const group of groups.items) {
    const events = notificationGroupEventsInput.parse({
      organizationId: f.orgA,
      groupKey: group.groupKey,
    });
    expect((await service.groupEvents(events)).items.map((item) => item.reactionEmoji)).toEqual([
      group.reactionEmoji,
    ]);
    const read = notificationGroupReadInput.parse({
      organizationId: f.orgA,
      groupKey: group.groupKey,
      through: group.newestCursor,
    });
    await service.markGroupRead(read);
  }
  expect((await service.groups({ limit: 20, filter: "unread", kinds: "reaction" })).items).toEqual(
    [],
  );
});

test("reactions notify only the author, group per message and emoji, and never alert or change message unreads", async () => {
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "reactions",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const root = await alice.sendMessage(channel.id, "Ready?");
  const reply = await alice.sendMessage(channel.id, "Details", root.id);
  const before = await alice.unreadCounts();
  await alice.toggleReaction(root.id, "👍");
  expect(await feed("alice").list()).toEqual([]);

  const changed = await commit(f.db, (db) =>
    createAcceptedMessagingService(db, { userId: "bob", organizationId: f.orgA }).toggleReaction(
      root.id,
      "👍",
    ),
  );
  expect(changed.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.alice),
    domain: "notifications",
  });
  expect(changed.hints).toContainEqual(
    expect.objectContaining({ domain: "messaging", scope: "reactions", messageId: root.id }),
  );
  expect(changed.push).toBeUndefined();
  await f.messaging("outsider", f.orgB).toggleReaction(root.id, "👍");
  await f.messaging("bob").toggleReaction(root.id, "🎉");
  await f.messaging("bob").toggleReaction(reply.id, "✅");

  const groups = await feed("alice").groups({ limit: 20, filter: "all", kinds: "reaction" });
  expect(groups.items).toHaveLength(3);
  expect(groups.items.find((item) => item.groupKey === `reaction:${root.id}:👍`)).toMatchObject({
    groupKey: `reaction:${root.id}:👍`,
    reactionEmoji: "👍",
    kind: "reaction",
    count: 2,
    otherActorCount: 1,
    actorName: "Outsider",
    alert: false,
    excerpt: "Ready?",
    conversationId: channel.id,
  });
  expect(groups.items.find((item) => item.groupKey === `reaction:${root.id}:🎉`)).toMatchObject({
    reactionEmoji: "🎉",
    count: 1,
    otherActorCount: 0,
    actorName: "Bob",
  });
  expect(groups.items.find((item) => item.messageId === reply.id)?.threadId).toBe(root.id);
  expect(await feed("bob").list()).toEqual([]);
  expect(await feed("outsider", f.orgB).list()).toEqual([]);
  expect(await alice.unreadCounts()).toEqual(before);
  expect((await feed("alice").groups({ limit: 20, filter: "all", direct: true })).items).toEqual(
    [],
  );
  const stored = await f.db.select().from(notifications);
  expect(stored.every((row) => row.pushDueAt === null)).toBe(true);
  const thumbs = groups.items.find((item) => item.groupKey === `reaction:${root.id}:👍`)!;
  await feed("alice").markGroupRead({ groupKey: thumbs.groupKey, through: thumbs.newestCursor });
  const unread = await feed("alice").groups({ limit: 20, filter: "unread", kinds: "reaction" });
  const expectedGroups: NotificationGroupKey[] = [
    `reaction:${root.id}:🎉`,
    `reaction:${reply.id}:✅`,
  ];
  expect(unread.items.map((item) => item.groupKey).sort()).toEqual(expectedGroups.sort());
  const events = await feed("alice").groupEvents({ groupKey: thumbs.groupKey, limit: 20 });
  expect(events.items.map((item) => item.reactionEmoji)).toEqual(["👍", "👍"]);
});

test("removing or re-adding the same emoji does not repeat a read notice", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "quiet-toggles",
    emails: ["bob@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(channel.id, "Ready?");
  const bob = f.messaging("bob");
  await bob.toggleReaction(message.id, "👍");
  const service = feed("alice");
  const group = (await service.groups({ limit: 20, filter: "all" })).items[0]!;
  await service.markGroupRead({ groupKey: group.groupKey, through: group.newestCursor });
  for (const emoji of ["👍", "👍"]) await bob.toggleReaction(message.id, emoji);
  const notices = await service.list();
  expect(notices).toHaveLength(1);
  expect(notices[0]?.id).toBe(group.id);
  expect(notices[0]?.readAt).not.toBeNull();
  expect((await service.groups({ limit: 20, filter: "unread" })).items).toEqual([]);
});

test("reaction notices disappear when the author loses access", async () => {
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "private-reactions",
    private: true,
    emails: ["alice@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(channel.id, "Private");
  await f.messaging("bob").toggleReaction(message.id, "👍");
  expect(await feed("alice").hasUnread()).toBe(true);
  await f.messaging("bob").removeMember(channel.id, f.alice);
  expect(await feed("alice").list()).toEqual([]);
  expect(await feed("alice").hasUnread()).toBe(false);
  expect((await feed("alice").groups({ limit: 20, filter: "all" })).items).toEqual([]);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, message.id)),
  ).toHaveLength(1);
});

test("deleted messages hide their reaction notices from groups, events, and unread indicators", async () => {
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "deleted-reactions",
    emails: ["bob@example.com"],
  });
  const message = await alice.sendMessage(channel.id, "Delete this");
  await f.messaging("bob").toggleReaction(message.id, "👍");
  await alice.deleteMessage(message.id);
  const service = feed("alice");
  expect(await service.list()).toEqual([]);
  expect(await service.hasUnread()).toBe(false);
  expect((await service.groups({ limit: 20, filter: "all" })).items).toEqual([]);
  expect(
    (await service.groupEvents({ groupKey: `reaction:${message.id}:👍`, limit: 20 })).items,
  ).toEqual([]);
});

test("a new reactor makes the message group unread without repeating earlier reactors", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "new-reactor",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(channel.id, "Ready?");
  await f.messaging("bob").toggleReaction(message.id, "👍");
  const service = feed("alice");
  await service.markAllRead();
  await f.messaging("outsider", f.orgB).toggleReaction(message.id, "👍");
  const group = (await service.groups({ limit: 20, filter: "unread" })).items[0]!;
  expect(group).toMatchObject({
    groupKey: `reaction:${message.id}:👍`,
    count: 2,
    unreadCount: 1,
    otherActorCount: 1,
    actorName: "Outsider",
  });
  const events = await service.groupEvents({ groupKey: group.groupKey, limit: 20 });
  expect(events.items.map((item) => item.actorName)).toEqual(["Outsider", "Bob"]);
});

test("reaction notices require a reactor bound to its own workspace", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "reaction-identity",
  });
  const message = await f.messaging("alice").sendMessage(channel.id, "Ready?");
  const notice = {
    organizationId: f.orgA,
    recipientActorEntityId: f.alice,
    kind: "reaction",
    messageId: message.id,
    eventKey: `reaction:${message.id}:${f.outsider}`,
    reactionEmoji: "👍",
    groupKey: `reaction:${message.id}:👍`,
  } satisfies typeof notifications.$inferInsert;
  expect(
    await rejection(
      f.db.insert(notifications).values({
        ...notice,
        reactionActorOrganizationId: f.orgA,
        reactionActorEntityId: f.outsider,
      }),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  expect(await rejection(f.db.insert(notifications).values(notice))).toMatchObject({
    cause: { code: "23514" },
  });
});
