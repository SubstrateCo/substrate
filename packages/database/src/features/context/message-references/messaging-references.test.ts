import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import { AccessDeniedError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { createAcceptedMessagingService } from "../../../testing/messaging";
import { rejection } from "../../../testing/rejection";
import { messagingMessages, messagingParticipants } from "../../messaging/schema";
import { notifications } from "../../notifications/schema";
import { createContextService } from "../service";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const scope = { userId: "alice", organizationId: f.orgA };

test("message references resolve standalone messages and exact replies with live reader access", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const source = await chat.createConversation({ kind: "channel", name: "Source" });
  const dm = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const standalone = await chat.sendMessage(dm.id, "Private standalone");
  const channelMessage = await chat.sendMessage(source.id, "Channel standalone");
  const root = await chat.sendMessage(dm.id, "Thread root");
  const reply = await chat.sendMessage(dm.id, "Exact reply", root.id);
  const context = createContextService(f.db, scope);
  const sent = await chat.sendMessage(
    source.id,
    [standalone, channelMessage, reply].map((message) => `@[message:${message.id}]`).join(" "),
  );
  const references = (await context.messagePage([sent.id]))[0]!.messaging;
  expect(references).toHaveLength(3);
  expect(
    (await context.search({ query: "", kind: "message", relatedToEntityId: sent.id }))
      .map((item) => item.id)
      .sort(),
  ).toEqual([standalone.id, channelMessage.id, reply.id].sort());
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id)),
  ).toEqual([]);
  expect(references).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "message",
        id: standalone.id,
        conversationId: dm.id,
        title: "Private standalone",
      }),
      expect.objectContaining({
        kind: "message",
        id: channelMessage.id,
        conversationId: source.id,
      }),
      expect.objectContaining({
        kind: "message",
        id: reply.id,
        conversationId: dm.id,
        title: "Exact reply",
      }),
    ]),
  );
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, dm.id),
        eq(messagingParticipants.actorEntityId, f.bob),
      ),
    );
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  expect((await bob.messagePage([sent.id]))[0]!.messaging.map((item) => item.id)).toEqual([
    channelMessage.id,
  ]);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, dm.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect((await context.messagePage([sent.id]))[0]!.messaging.map((item) => item.id)).toEqual([
    channelMessage.id,
  ]);
  const before = await chat.listMessages(source.id);
  expect(
    await rejection(chat.sendMessage(source.id, `@[message:${standalone.id}]`)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await chat.listMessages(source.id)).toEqual(before);
});

test("message references reject deleted and foreign-workspace targets without publishing", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const source = await chat.createConversation({ kind: "channel", name: "Source" });
  const target = await chat.sendMessage(source.id, "Will be deleted");
  const sent = await chat.sendMessage(source.id, `@[message:${target.id}]`);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, target.id));
  expect((await createContextService(f.db, scope).messagePage([sent.id]))[0]!.messaging).toEqual(
    [],
  );
  const foreignChat = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  const foreign = await foreignChat.createConversation({
    kind: "channel",
    name: "Foreign",
    private: true,
    emails: ["alice@example.com"],
  });
  const foreignMessage = await foreignChat.sendMessage(foreign.id, "Foreign secret");
  const before = await chat.listMessages(source.id);
  for (const id of [target.id, foreignMessage.id, crypto.randomUUID()])
    expect(await rejection(chat.sendMessage(source.id, `@[message:${id}]`))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect(await chat.listMessages(source.id)).toEqual(before);
});

test("hashtag search returns channels and distinct threads, not DMs or standalone messages", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  const dm = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await chat.sendMessage(channel.id, "Standalone Launch");
  const root = await chat.sendMessage(channel.id, "Checklist");
  await chat.sendMessage(channel.id, "Launch reply one", root.id);
  await chat.sendMessage(channel.id, "Launch reply two", root.id);
  const dmRoot = await chat.sendMessage(dm.id, "Launch DM");
  await chat.sendMessage(dm.id, "Launch DM reply", dmRoot.id);
  const context = createContextService(f.db, scope);
  expect((await context.search({ kind: "channel", query: "Launch" })).map((row) => row.id)).toEqual(
    [channel.id],
  );
  expect(await context.search({ kind: "thread", query: "Launch" })).toMatchObject([
    {
      id: root.id,
      kind: "thread",
      title: "Checklist",
      conversationId: channel.id,
      threadId: root.id,
      conversationName: "Launch",
    },
  ]);
});

test("references are checked on send, resolve with live access, and expose safe related records", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const source = await chat.createConversation({ kind: "channel", name: "Source" });
  const target = await chat.createConversation({
    kind: "channel",
    name: "Private target",
    private: true,
  });
  const root = await chat.sendMessage(target.id, "Target thread");
  await chat.sendMessage(target.id, "Reply", root.id);
  const body = `See @[channel:${target.id}] @[thread:${root.id}] @[channel:${target.id}]`;
  const sent = await chat.sendMessage(source.id, body);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id)),
  ).toEqual([]);
  const context = createContextService(f.db, scope);
  expect((await context.messagePage([sent.id]))[0]?.messaging).toMatchObject([
    { id: target.id, kind: "channel", title: "Private target" },
    { id: root.id, kind: "thread", title: "Target thread" },
  ]);
  expect(
    (await context.search({ query: "", relatedToEntityId: sent.id })).map((row) => row.id),
  ).toEqual(expect.arrayContaining([target.id, root.id]));
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  expect((await bob.messagePage([sent.id]))[0]?.messaging).toEqual([]);
  expect(await rejection(bob.search({ query: "", relatedToEntityId: root.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const before = await f.db.select().from(messagingMessages);
  expect(
    await rejection(
      createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA }).sendMessage(
        source.id,
        body,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messagingMessages)).toEqual(before);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, target.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect((await context.messagePage([sent.id]))[0]?.messaging).toEqual([]);
});

test("invalid target kinds, reply targets, and cross-workspace references roll back", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const source = await chat.createConversation({ kind: "channel", name: "Source" });
  const root = await chat.sendMessage(source.id, "Root");
  const reply = await chat.sendMessage(source.id, "Reply", root.id);
  const dm = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const foreign = await createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  }).createConversation({ kind: "channel", name: "Foreign" });
  const before = await f.db.select().from(messagingMessages);
  for (const body of [
    `@[channel:${dm.id}]`,
    `@[thread:${reply.id}]`,
    `@[channel:${foreign.id}]`,
    `@[channel:${source.id}] @[thread:${crypto.randomUUID()}]`,
  ])
    expect(await rejection(chat.sendMessage(source.id, body))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messagingMessages)).toEqual(before);
});

test("shared foreign source conversations cannot suggest or save local hashtag references", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const foreignChat = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  const shared = await foreignChat.createConversation({
    kind: "channel",
    name: "Shared",
    private: true,
    emails: ["alice@example.com"],
  });
  const chat = createAcceptedMessagingService(f.db, scope);
  const local = await chat.createConversation({ kind: "channel", name: "Local" });
  const context = createContextService(f.db, scope);
  for (const kind of ["channel", "thread"] as const) {
    expect(await context.search({ query: "", kind, conversationId: shared.id })).toEqual([]);
  }
  expect(await rejection(chat.sendMessage(shared.id, `@[channel:${local.id}]`))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await chat.listMessages(shared.id)).toEqual([]);
});

test("channel renames resolve live labels and removed thread targets lose their derived relationships", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const chat = createAcceptedMessagingService(f.db, scope);
  const source = await chat.createConversation({ kind: "channel", name: "Source" });
  const target = await chat.createConversation({ kind: "channel", name: "Original" });
  const root = await chat.sendMessage(target.id, "Thread");
  const reply = await chat.sendMessage(target.id, "Reply", root.id);
  const sent = await chat.sendMessage(source.id, `@[channel:${target.id}] @[thread:${root.id}]`);
  await f.db.update(entities).set({ title: "Renamed" }).where(eq(entities.entityId, target.id));
  const context = createContextService(f.db, scope);
  expect((await context.messagePage([sent.id]))[0]?.messaging).toMatchObject([
    { id: target.id, kind: "channel", title: "Renamed" },
    { id: root.id, kind: "thread", conversationName: "Renamed" },
  ]);
  await f.db.delete(messagingMessages).where(eq(messagingMessages.id, reply.id));
  await f.db.delete(messagingMessages).where(eq(messagingMessages.id, root.id));
  expect((await context.messagePage([sent.id]))[0]?.messaging.map((item) => item.kind)).toEqual([
    "channel",
  ]);
});
