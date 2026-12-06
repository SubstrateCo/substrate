import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { member, notifications, entityActivity, user } from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { messageEntityReferences } from "../context/schema";
import { createContextService } from "../context/service";
import { createFeedService } from "../notifications/service";
import { messagingConversations, messagingMessages } from "./schema";
import { createMessagingService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const chat = f.messaging;
const listed = async (userId: string, organizationId = f.orgA) =>
  (await chat(userId, organizationId).listConversations()).map((row) => ({
    id: row.id,
    joined: row.joined,
  }));

const verified = f.verifyEmails;

test("a public mention does not join the person, but adding them makes them a live member", async () => {
  await verified();
  const channel = await chat("alice").createConversation({
    kind: "channel",
    name: "agent-behavior",
  });
  await chat("alice").sendMessage(channel.id, `@[person:${f.bob}] add here`);
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: false }]);
  expect(await chat("alice").addMembers(channel.id, ["bob@example.com"])).toEqual({ added: 1 });
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: true }]);
  expect(
    (await chat("bob").listMembers(channel.id)).some((person) => person.userId === "bob"),
  ).toBe(true);
  const sent = await chat("bob").sendMessage(channel.id, "I can participate");
  expect(
    (await chat("alice").listMessages(channel.id)).some((message) => message.id === sent.id),
  ).toBe(true);
});

test("leaving a private conversation removes access until the owner adds the member back", async () => {
  await verified();
  const channel = await chat("alice").createConversation({
    kind: "channel",
    name: "private",
    private: true,
    emails: ["bob@example.com"],
  });
  const before = await chat("bob").sendMessage(channel.id, "before leaving");
  await chat("bob").leaveConversation(channel.id);
  expect(await listed("bob")).toEqual([]);
  expect(await rejection(chat("bob").listMessages(channel.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(chat("bob").sendMessage(channel.id, "back?"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await chat("alice").listMembers(channel.id)).map((person) => person.userId)).toEqual([
    "alice",
  ]);
  expect((await chat("alice").listMessages(channel.id)).map((message) => message.id)).toEqual([
    before.id,
  ]);
  expect(await chat("alice").addMembers(channel.id, ["bob@example.com"])).toEqual({ added: 1 });
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: true }]);
});

test("leaving a public channel hides it and stops reply alerts, while posting rejoins", async () => {
  await verified();
  const channel = await chat("alice").createConversation({ kind: "channel", name: "general" });
  const root = await chat("bob").sendMessage(channel.id, "root");
  await chat("bob").leaveConversation(channel.id);
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: false }]);
  expect(await chat("bob").listMessages(channel.id)).toHaveLength(1);
  const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  await chat("alice").sendMessage(channel.id, "reply", root.id);
  expect(await feed.list()).toEqual([]);
  await chat("alice").sendMessage(channel.id, `@[person:${f.bob}]`, root.id);
  expect((await feed.list()).map((item) => item.kind)).toEqual(["mention"]);
  await chat("bob").sendMessage(channel.id, "back");
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: true }]);
});

test("public channels are listed as joined only for active members", async () => {
  await verified();
  const channel = await chat("alice").createConversation({ kind: "channel", name: "general" });
  expect(await listed("alice")).toEqual([{ id: channel.id, joined: true }]);
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: false }]);
  await chat("bob").leaveConversation(channel.id);
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: false }]);
  await chat("bob").joinConversation(channel.id);
  expect(await listed("bob")).toEqual([{ id: channel.id, joined: true }]);
});

test("owners pass ownership before leaving, and the last member must delete instead", async () => {
  await verified();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const group = await chat("alice").createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  expect(await rejection(chat("alice").leaveConversation(group.id))).toBeInstanceOf(ConflictError);
  expect(await rejection(chat("alice").leaveConversation(group.id, "nobody"))).toBeInstanceOf(
    ValidationError,
  );
  await chat("alice").leaveConversation(group.id, "bob");
  const [owned] = await f.db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, group.id));
  expect(owned!.createdBy).toBe("bob");
  expect(await rejection(chat("alice").addMembers(group.id, ["alice@example.com"]))).toBeInstanceOf(
    AccessDeniedError,
  );
  await chat("outsider", f.orgB).leaveConversation(group.id);
  expect(await rejection(chat("bob").leaveConversation(group.id))).toBeInstanceOf(ConflictError);
  expect(await rejection(chat("bob").leaveConversation(group.id, "outsider"))).toBeInstanceOf(
    ValidationError,
  );
});

test("direct messages cannot be left, but their owner can delete them", async () => {
  await verified();
  const dm = await chat("bob").createConversation({ kind: "dm", emails: ["alice@example.com"] });
  expect(await rejection(chat("bob").leaveConversation(dm.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(chat("alice").deleteConversation(dm.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await chat("bob").listConversations())[0]).toMatchObject({
    id: dm.id,
    canManage: false,
    canDelete: true,
  });
  await chat("bob").sendMessage(dm.id, "Remove this history");
  expect(await chat("bob").deleteConversation(dm.id)).toEqual({ deleted: true });
  expect(await chat("bob").listConversations()).toEqual([]);
  expect(await chat("alice").listConversations()).toEqual([]);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.conversationId, dm.id)),
  ).toEqual([]);
  const replacement = await chat("bob").createConversation({
    kind: "dm",
    emails: ["alice@example.com"],
  });
  expect(replacement.id).not.toBe(dm.id);
});

test("owners and admins of the owning organization manage conversations without reading them", async () => {
  await verified();
  const secret = await chat("bob").createConversation({
    kind: "channel",
    name: "secret",
    private: true,
  });
  expect(
    await rejection(chat("alice").addMembers(secret.id, ["outside@example.com"])),
  ).toBeInstanceOf(AccessDeniedError);
  await chat("bob").sendMessage(secret.id, "private words");
  expect(await listed("alice")).toEqual([]);
  expect(await rejection(chat("alice").listMessages(secret.id))).toBeInstanceOf(AccessDeniedError);
  // The list carries a member count; the members load on demand, for admins only.
  expect(await chat("alice").listManagedConversations()).toEqual([
    expect.objectContaining({
      id: secret.id,
      name: "secret",
      private: true,
      ownerName: "Bob",
      memberCount: 1,
    }),
  ]);
  expect(
    (await chat("alice").listManagedMembers(secret.id)).map((person) => person.userId),
  ).toEqual(["bob"]);
  expect(await rejection(chat("bob").listManagedConversations())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(chat("bob").listManagedMembers(secret.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(chat("alice").addMembers(secret.id, ["alice@example.com"])),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(chat("alice").transferOwnership(secret.id, "alice"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(chat("alice").listMessages(secret.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(chat("outsider", f.orgB).deleteConversation(secret.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(chat("alice").transferOwnership(secret.id, "outsider"))).toBeInstanceOf(
    AccessDeniedError,
  );
  const [owned] = await f.db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, secret.id));
  expect(owned!.createdBy).toBe("bob");
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(chat("alice").deleteConversation(secret.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(member).set({ role: "admin" }).where(eq(member.userId, "alice"));
  await chat("alice").deleteConversation(secret.id);
  expect(await listed("bob")).toEqual([]);
});

test("members who are not the owner cannot delete or change the owner", async () => {
  await verified();
  const channel = await chat("bob").createConversation({
    kind: "channel",
    name: "team",
    emails: ["alice@example.com"],
  });
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(chat("alice").deleteConversation(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(chat("alice").transferOwnership(channel.id, "alice"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await chat("bob").listConversations())[0]).toMatchObject({ canManage: true });
  expect((await chat("alice").listConversations())[0]).toMatchObject({ canManage: false });
});

test("deleting a conversation keeps task history and removes links, references and alerts", async () => {
  await verified();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  const channel = await chat("alice").createConversation({
    kind: "channel",
    name: "doomed",
    emails: ["bob@example.com"],
  });
  const other = await chat("alice").createConversation({ kind: "channel", name: "other" });
  const source = await chat("alice").sendMessage(channel.id, `Hi @[person:${f.bob}]`);
  const task = await createContextService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: source.id,
    projectEntityId: project.entityId,
    title: "Follow up",
  });
  await chat("alice").sendMessage(other.id, `See @[channel:${channel.id}]`);

  const { hints } = await (await f.forSession("alice")).messaging.deleteConversation(channel.id);

  // The deletion names the conversation: readers drop only what they show of it.
  const removed = {
    domain: "messaging" as const,
    scope: "removed" as const,
    conversationId: channel.id,
  };
  expect(hints).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.user("bob"), ...removed },
      { audience: realtimeKeys.organization(f.orgA), ...removed },
      { audience: realtimeKeys.organization(f.orgA), domain: "context" },
      { audience: realtimeKeys.actor(f.orgA, f.bob), domain: "notifications" },
    ]),
  );
  expect(
    await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.conversationId, channel.id)),
  ).toEqual([]);
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, source.id)),
  ).toEqual([]);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, source.id)),
  ).toEqual([]);
  const history = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, task.entityId));
  expect(history.find((row) => row.action === "created_from_message")).toMatchObject({
    conversationId: null,
    messageId: null,
  });
  expect(
    (await (await f.forSession("alice")).activity.list(task.entityId)).items.map(
      (row) => row.action,
    ),
  ).toContain("created_from_message");
});

test("delete impact counts only linked work the caller can read", async () => {
  await verified();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Bob's" });
  const channel = await chat("bob").createConversation({ kind: "channel", name: "general" });
  const message = await chat("bob").sendMessage(channel.id, "Plan");
  const context = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  for (const title of ["One", "Two"])
    await context.createTaskFromMessage({
      requestId: crypto.randomUUID(),
      messageId: message.id,
      projectEntityId: project.entityId,
      title,
    });
  expect(await chat("bob").deleteImpact(channel.id)).toEqual({ linkedWork: 2 });
  await f.db.insert(user).values({
    id: "carol",
    name: "Carol",
    email: "carol@example.com",
    emailVerified: true,
  });
  await f.db.insert(member).values({ id: "carol-a", userId: "carol", organizationId: f.orgA });
  await chat("carol").sendMessage(channel.id, "joined");
  await chat("bob").transferOwnership(channel.id, "carol");
  expect(await chat("carol").deleteImpact(channel.id)).toEqual({ linkedWork: 0 });
});

test("delete impact reads a managed conversation once and needs no second session read", async () => {
  await verified();
  const project = await f.forActor(f.bob).projects.create({ name: "Bob's" });
  const secret = await chat("bob").createConversation({
    kind: "channel",
    name: "secret",
    private: true,
  });
  const message = await chat("bob").sendMessage(secret.id, "Plan");
  const context = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  for (const title of ["One", "Two"])
    await context.createTaskFromMessage({
      requestId: crypto.randomUUID(),
      messageId: message.id,
      projectEntityId: project.entityId,
      title,
    });
  const { db, queries } = recordQueries();
  const admin = createMessagingService(db, { userId: "alice", organizationId: f.orgA });
  expect(await admin.deleteImpact(secret.id)).toEqual({ linkedWork: 0 });
  expect(queries.filter((query) => query.includes('from "messaging_conversations"'))).toHaveLength(
    1,
  );
  expect(queries.filter((query) => query.includes('from "user"'))).toHaveLength(1);
  expect(await rejection(chat("alice").listMessages(secret.id))).toBeInstanceOf(AccessDeniedError);
  const agent = await ownedAgent(f);
  const dm = await chat("bob").createConversation({ kind: "dm", emails: ["alice@example.com"] });
  for (const [viewer, id] of [
    [chat("outsider", f.orgB), secret.id],
    [createMessagingService(f.db, { ...agent.identity, actorEntityId: agent.actorId }), secret.id],
    [chat("alice"), dm.id],
    [chat("alice"), crypto.randomUUID()],
  ] as const)
    expect(await rejection(viewer.deleteImpact(id))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(chat("alice").deleteImpact(secret.id))).toBeInstanceOf(AccessDeniedError);
});

test("agents cannot leave, delete, or manage conversations", async () => {
  await verified();
  const channel = await chat("alice").createConversation({ kind: "channel", name: "general" });
  const agent = createAcceptedMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: crypto.randomUUID(),
  });
  expect(await rejection(agent.deleteConversation(channel.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(agent.leaveConversation(channel.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(agent.transferOwnership(channel.id, "bob"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("a post racing a conversation deletion is denied and leaves no message", async () => {
  await verified();
  const channel = await chat("alice").createConversation({ kind: "channel", name: "doomed" });
  await chat("bob").sendMessage(channel.id, "joined");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const open = f.db.transaction(async (tx) => {
    await createMessagingService(tx, {
      userId: "alice",
      organizationId: f.orgA,
    }).deleteConversation(channel.id);
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let posting: Promise<unknown> | undefined;
  try {
    const holder = await held.promise;
    posting = rejection(chat("bob").sendMessage(channel.id, "too late"));
    await untilBlockedBy(holder, posting);
  } finally {
    release.resolve();
    await open;
  }
  expect(await posting).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messagingMessages)).toEqual([]);
});

test("a transfer racing the new owner's removal never leaves an owner who is not a member", async () => {
  await verified();
  for (let round = 0; round < 5; round++) {
    const channel = await chat("alice").createConversation({
      kind: "channel",
      name: `handover ${round}`,
      private: true,
      emails: ["bob@example.com"],
    });
    const results = await Promise.allSettled([
      chat("alice").transferOwnership(channel.id, "bob"),
      chat("alice").removeMember(channel.id, f.bob),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const [stored] = await f.db
      .select()
      .from(messagingConversations)
      .where(eq(messagingConversations.id, channel.id));
    const members = (await chat("alice").listManagedMembers(channel.id)).map(
      (person) => person.userId,
    );
    expect(members).toContain(stored!.createdBy);
  }
});
