import { AccessDeniedError } from "../../../errors";
import { member, messagingParticipants, messagingReactions, user } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const fixture = setupDatabase();
const service = fixture.messaging;

test("joined reactors add and remove without writing membership", async () => {
  const { db, queries } = recordQueries();
  const alice = createMessagingService(db, { userId: "alice", organizationId: fixture.orgA });
  const channel = await alice.createConversation({ kind: "channel", name: "joined" });
  const message = await alice.sendMessage(channel.id, "react");
  queries.length = 0;
  expect((await alice.toggleReaction(message.id, "👍")).active).toBe(true);
  expect((await alice.toggleReaction(message.id, "👍")).active).toBe(false);
  expect(
    queries.filter((query) => query.startsWith('insert into "messaging_participants"')),
  ).toEqual([]);
});

test("an independent emoji commits while the first toggle is still open", async () => {
  const alice = service("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "independent" });
  const message = await alice.sendMessage(channel.id, "toggle");
  let second!: Promise<{ active: boolean }>;
  const visible = await fixture.db.transaction(async (tx) => {
    const chat = createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA });
    await chat.toggleReaction(message.id, "👍");
    second = alice.toggleReaction(message.id, "🎉");
    await untilBlockedBy(await backendOf(tx), second);
    return (await chat.listMessages(channel.id))[0]!.reactions.map((row) => row.emoji);
  });
  expect((await second).active).toBe(true);
  expect(visible).toContain("🎉");
});

test("three overlapping toggles each change the same reaction once", async () => {
  const alice = service("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "race" });
  const message = await alice.sendMessage(channel.id, "toggle");
  const pending: Promise<{ active: boolean }>[] = [];
  await fixture.db.transaction(async (tx) => {
    const chat = createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA });
    expect((await chat.toggleReaction(message.id, "👍")).active).toBe(true);
    pending.push(alice.toggleReaction(message.id, "👍"), alice.toggleReaction(message.id, "👍"));
    await untilBlockedBy(await backendOf(tx), ...pending);
  });
  expect((await Promise.all(pending)).filter((result) => result.active)).toHaveLength(1);
  expect((await alice.listMessages(channel.id))[0]?.reactions).toEqual([
    { emoji: "👍", count: 1, reacted: true },
  ]);
});

test("reactor pages are bounded, message-local, filterable and deduplicate people", async () => {
  const alice = service("alice");
  const bob = service("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const first = await alice.sendMessage(channel.id, "first");
  const second = await alice.sendMessage(channel.id, "second");
  await alice.toggleReaction(first.id, "👍");
  await alice.toggleReaction(first.id, "❤️");
  await bob.toggleReaction(first.id, "👍");
  await bob.toggleReaction(second.id, "🎉");
  const page = await alice.listReactions(first.id, { limit: 1 });
  expect(page.items).toHaveLength(1);
  expect(page.nextCursor).toBe(page.items[0]!.actorId);
  const next = await alice.listReactions(first.id, { afterActorId: page.nextCursor!, limit: 1 });
  expect(next.items).toHaveLength(1);
  expect(next.nextCursor).toBeNull();
  const people = [...page.items, ...next.items];
  expect(people.map((person) => person.name).sort()).toEqual(["Alice", "Bob"]);
  expect(people.find((person) => person.name === "Alice")).toMatchObject({
    self: true,
    emojis: ["❤️", "👍"],
  });
  expect(people.find((person) => person.name === "Bob")).toMatchObject({
    self: false,
    emojis: ["👍"],
  });
  const hearts = await alice.listReactions(first.id, { emoji: "❤️" });
  expect(hearts.items.map((person) => person.name)).toEqual(["Alice"]);
  expect(await alice.listReactions(first.id, { emoji: "🎉" })).toEqual({
    items: [],
    nextCursor: null,
  });
});

test("reactor names require message read access, including organization owners", async () => {
  const channel = await service("bob").createConversation({
    kind: "channel",
    private: true,
    name: "private",
  });
  const message = await service("bob").sendMessage(channel.id, "private");
  await service("bob").toggleReaction(message.id, "👍");
  for (const viewer of [service("alice"), service("outsider", fixture.orgB)]) {
    expect(await rejection(viewer.listReactions(message.id))).toBeInstanceOf(AccessDeniedError);
  }
  expect(await rejection(service("bob").listReactions(crypto.randomUUID()))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("reactor access checks the message and conversation in one statement without bodies", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const message = await service("alice").sendMessage(channel.id, "a long body");
  await service("alice").toggleReaction(message.id, "👍");
  await service("bob").toggleReaction(message.id, "🎉");
  const recording = recordQueries();
  const page = await createMessagingService(recording.db, {
    userId: "alice",
    organizationId: fixture.orgA,
  }).listReactions(message.id);
  expect(page).toEqual({
    items: [fixture.alice, fixture.bob].sort().map((actorId) => ({
      actorId,
      name: actorId === fixture.alice ? "Alice" : "Bob",
      image: null,
      avatar: null,
      provider: null,
      type: "human",
      self: actorId === fixture.alice,
      emojis: [actorId === fixture.alice ? "👍" : "🎉"],
    })),
    nextCursor: null,
  });
  const reactorsAt = recording.queries.findIndex((query) => query.includes("array_agg"));
  const access = recording.queries
    .slice(0, reactorsAt)
    .filter((query) => /"messaging_(messages|conversations)"/.test(query));
  expect(access).toHaveLength(1);
  expect(access[0]).toContain('inner join "messaging_conversations"');
  expect(recording.queries.some((query) => query.includes('"messaging_messages"."body"'))).toBe(
    false,
  );
});

test("partner reactors reuse conversation-scoped profiles without revealing member-only details", async () => {
  const alice = service("alice");
  const partner = service("outsider", fixture.orgB);
  const channel = await alice.createConversation({
    kind: "channel",
    name: "shared",
    private: true,
    emails: ["outside@example.com"],
  });
  const message = await alice.sendMessage(channel.id, "shared");
  await partner.toggleReaction(message.id, "👍");
  const page = await alice.listReactions(message.id);
  expect(page.items).toMatchObject([
    { actorId: fixture.outsider, name: "Outsider", image: null, self: false },
  ]);
  expect(await alice.getProfile(channel.id, fixture.outsider)).toMatchObject({
    name: "Outsider",
    external: true,
    email: null,
    image: null,
  });
});

test("joined reactor metadata shows agent avatars to every viewer and partner pictures to conversation members", async () => {
  const agent = await ownedAgent(fixture);
  const image = `/api/v1/files/pictures/avatar/outsider?v=${crypto.randomUUID()}`;
  await fixture.db.update(user).set({ image }).where(eq(user.id, "outsider"));
  const channel = await service("alice").createConversation({
    kind: "channel",
    name: "Metadata",
    emails: ["outside@example.com", "bob@example.com"],
  });
  await fixture.db.insert(messagingParticipants).values({
    organizationId: fixture.orgA,
    conversationId: channel.id,
    actorEntityId: agent.actorId,
    actorType: "agent",
  });
  const message = await service("alice").sendMessage(channel.id, "Metadata");
  await fixture.db.insert(messagingReactions).values(
    [agent.actorId, fixture.outsider].map((actorEntityId) => ({
      messageId: message.id,
      conversationId: channel.id,
      actorEntityId,
      emoji: "👍",
    })),
  );
  const recording = recordQueries();
  const owner = createMessagingService(recording.db, {
    userId: "alice",
    organizationId: fixture.orgA,
  });
  expect((await owner.listReactions(message.id)).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        actorId: agent.actorId,
        name: "Research",
        image: null,
        avatar: "100000",
      }),
      expect.objectContaining({ actorId: fixture.outsider, name: "Outsider", image }),
    ]),
  );
  const query = recording.queries.find((query) => query.includes("array_agg"))!;
  expect(query).toContain('left join "user_agents"');
  expect(query).toContain('left join "member"');
  expect(query).not.toMatch(/dn_user|dn_agent|picture_user|picture_agent|picture_member/);
  expect(
    (await service("bob").listReactions(message.id)).items.find(
      (row) => row.actorId === agent.actorId,
    ),
  ).toMatchObject({ image: null, avatar: "100000" });
  await fixture.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.actorEntityId, fixture.outsider));
  expect(
    (await service("bob").listReactions(message.id)).items.find(
      (row) => row.actorId === fixture.outsider,
    )?.image,
  ).toBeNull();
  await fixture.db.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: fixture.orgA,
    userId: "outsider",
    role: "member",
  });
  expect(
    (await service("bob").listReactions(message.id)).items.find(
      (row) => row.actorId === fixture.outsider,
    )?.image,
  ).toBe(image);
  await fixture.db
    .update(user)
    .set({ image: "https://example.test/tracker.png" })
    .where(eq(user.id, "outsider"));
  expect(
    (await service("bob").listReactions(message.id)).items.find(
      (row) => row.actorId === fixture.outsider,
    )?.image,
  ).toBeNull();
});
