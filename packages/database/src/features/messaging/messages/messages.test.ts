import { messagingLimits } from "@substrate/contracts/messaging/input";
import { attentionHint, realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { workspaceContext } from "../../../core/session/workspace";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { user, member } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, raceCommit, untilBlockedBy } from "../../../testing/locks";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { createContextService } from "../../context/service";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  messagingReactions,
} from "../schema";
import { createMessagingRepository, createMessagingService } from "../service";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const fixture = setupDatabase();
const service = fixture.messaging;

test("an archived channel rejects fresh sends without claiming the conversation", async () => {
  const alice = service("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "closed" });
  await alice.setChannelArchived(channel.id, true);
  const { db, queries } = recordQueries();
  const chat = createMessagingService(db, { userId: "alice", organizationId: fixture.orgA });
  expect(await rejection(chat.sendMessage(channel.id, "late"))).toBeInstanceOf(ValidationError);
  expect(queries.filter((query) => query.startsWith('update "messaging_conversations"'))).toEqual(
    [],
  );
});

test("a channel send that wins against archive remains readable and replayable", async () => {
  const alice = service("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "closing" });
  const requestId = crypto.randomUUID();
  await raceCommit(
    (tx) =>
      createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA }).sendMessage(
        channel.id,
        "last",
        undefined,
        requestId,
      ),
    () => alice.setChannelArchived(channel.id, true),
  );
  const replay = await alice.sendMessage(channel.id, "last", undefined, requestId);
  expect((await alice.listMessages(channel.id)).map((row) => row.id)).toEqual([replay.id]);
  expect(await rejection(alice.sendMessage(channel.id, "late"))).toBeInstanceOf(ValidationError);
});

test("send and replay reuse the authenticated identity", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const { db, queries } = recordQueries();
  const chat = createMessagingService(db, { userId: "alice", organizationId: fixture.orgA });
  const requestId = crypto.randomUUID();
  const sent = await chat.sendMessage(channel.id, "hello", undefined, requestId);
  expect(sent).toMatchObject({ authorName: "Alice", body: "hello", replyCount: 0, reactions: [] });
  const redundant = () => queries.filter((query) => query.startsWith('select "name" from "user"'));
  expect(redundant()).toEqual([]);
  expect(
    queries.filter((query) => query.startsWith('insert into "messaging_participants"')),
  ).toEqual([]);
  queries.length = 0;
  expect(await chat.sendMessage(channel.id, "hello", undefined, requestId)).toEqual(sent);
  expect(redundant()).toEqual([]);
  expect((await service("alice").listMessages(channel.id)).map((item) => item.id)).toEqual([
    sent.id,
  ]);
  expect(
    await rejection(chat.sendMessage(channel.id, "changed", undefined, requestId)),
  ).toBeInstanceOf(ConflictError);
  expect(await rejection(chat.sendMessage(channel.id, "hello", sent.id, requestId))).toBeInstanceOf(
    ConflictError,
  );
  const other = await service("alice").createConversation({ kind: "channel", name: "other" });
  expect(await rejection(chat.sendMessage(other.id, "hello", undefined, requestId))).toBeInstanceOf(
    ConflictError,
  );
});

test("a sent message reads as its page shows it, with the message before it, in one statement", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "rows" });
  const first = await service("bob").sendMessage(channel.id, "first");
  const root = await service("alice").sendMessage(channel.id, "root");
  const reply = await service("alice").sendMessage(channel.id, "reply", root.id);
  const scope = { userId: "alice", organizationId: fixture.orgA };
  const recorded = recordQueries();
  const alice = createMessagingRepository(
    recorded.db,
    scope,
    await workspaceContext(fixture.db, scope),
  );
  const row = await alice.sentMessageRow(root);
  expect(recorded.queries).toHaveLength(1);
  expect(row).toEqual({
    ...(await service("alice").listMessages(channel.id)).at(-1)!,
    previousMessageId: first.id,
  });
  expect(await alice.sentMessageRow(reply)).toEqual({
    ...(await service("alice").listMessages(channel.id, root.id)).at(-1)!,
    previousMessageId: null,
  });
  const outsider = createMessagingService(fixture.db, {
    userId: "outsider",
    organizationId: fixture.orgB,
  });
  expect(await outsider.sentMessageRow(root)).toBeUndefined();
});

test("reply summaries distinguish deleted placeholders from live replies", async () => {
  const alice = service("alice");
  const bob = service("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "deleted-replies" });
  const root = await alice.sendMessage(channel.id, "root");
  const first = await bob.sendMessage(channel.id, "first", root.id);
  const second = await bob.sendMessage(channel.id, "second", root.id);
  const context = createContextService(fixture.db, {
    userId: "alice",
    organizationId: fixture.orgA,
  });
  const check = async (hasLiveReplies: boolean) => {
    const expected = { replyCount: 2, hasLiveReplies };
    expect((await alice.listMessages(channel.id))[0]).toMatchObject(expected);
    expect((await alice.listMessagePreview(channel.id))[0]).toMatchObject(expected);
    expect(await alice.messageSummary(channel.id, root.id)).toMatchObject(expected);
    expect((await context.messageTarget(channel.id, root.id)).message).toMatchObject(expected);
  };
  await bob.deleteMessage(first.id);
  await check(true);
  await bob.deleteMessage(second.id);
  await check(false);
  await alice.deleteMessage(root.id);
  await check(false);
});

test("a message summary reads a page row's reactions and reply count in one statement", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "summary" });
  const root = await service("alice").sendMessage(channel.id, "root");
  const reply = await service("bob").sendMessage(channel.id, "reply", root.id);
  await service("bob").sendMessage(channel.id, "another", root.id);
  await service("bob").toggleReaction(root.id, "👍");
  await service("alice").toggleReaction(root.id, "👍");
  await service("bob").toggleReaction(reply.id, "🎉");
  const scope = { userId: "alice", organizationId: fixture.orgA };
  const recorded = recordQueries();
  const alice = createMessagingRepository(
    recorded.db,
    scope,
    await workspaceContext(fixture.db, scope),
  );
  const summary = await alice.messageSummary(channel.id, root.id);
  expect(recorded.queries).toHaveLength(1);
  const [pageRoot] = await service("alice").listMessages(channel.id);
  expect(summary).toEqual({
    reactions: pageRoot!.reactions,
    replyCount: 2,
    hasLiveReplies: true,
  });
  expect(summary.reactions).toEqual([{ emoji: "👍", count: 2, reacted: true }]);
  expect(await alice.messageSummary(channel.id, reply.id)).toEqual({
    reactions: [{ emoji: "🎉", count: 1, reacted: false }],
    replyCount: 0,
    hasLiveReplies: false,
  });
  const other = await service("alice").createConversation({ kind: "channel", name: "other" });
  expect(await rejection(alice.messageSummary(other.id, root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  const outsider = createMessagingService(fixture.db, {
    userId: "outsider",
    organizationId: fixture.orgB,
  });
  expect(await rejection(outsider.messageSummary(channel.id, root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("concurrent sends with one request create one message and both return it", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "retry" });
  const version = async () =>
    (
      await fixture.db
        .select({ version: messagingConversations.version })
        .from(messagingConversations)
        .where(eq(messagingConversations.id, channel.id))
    )[0]!.version;
  const before = await version();
  const requestId = crypto.randomUUID();
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const open = fixture.db.transaction(async (tx) => {
    const sent = await createMessagingService(tx, {
      userId: "alice",
      organizationId: fixture.orgA,
    }).sendMessage(channel.id, "hello", undefined, requestId);
    held.resolve(await backendOf(tx));
    await release.promise;
    return sent;
  });
  const holder = await held.promise;
  const retry = service("alice").sendMessage(channel.id, "hello", undefined, requestId);
  const changed = rejection(
    service("alice").sendMessage(channel.id, "changed", undefined, requestId),
  );
  await untilBlockedBy(holder, retry, changed);
  release.resolve();
  const [first, second] = await Promise.all([open, retry]);
  expect(await changed).toBeInstanceOf(ConflictError);
  expect(second.id).toBe(first.id);
  const rows = await fixture.db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(eq(messagingMessages.requestId, requestId));
  expect(rows).toEqual([{ id: first.id }]);
  expect(await version()).toBe(before);
});

test("message views omit request IDs and internal columns, which no reader uses", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "ids" });
  const requestId = crypto.randomUUID();
  const sent = await service("alice").sendMessage(channel.id, "hello", undefined, requestId);
  await service("bob").settleMessage(sent.id);
  const [own] = await service("alice").listMessages(channel.id);
  const [seen] = await service("bob").listMessages(channel.id);
  expect(seen).toMatchObject({ id: sent.id, settledByName: "Bob" });
  for (const view of [sent, own, seen])
    for (const column of [
      "requestId",
      "settledByActorEntityId",
      "authorOrganizationId",
      "isRoot",
      "threadRoot",
    ])
      expect(view).not.toHaveProperty(column);
});

test("send hints come from the write itself and describe only what the message changed", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const conversation = realtimeKeys.conversation(channel.id);
  const project = await fixture.forActor(fixture.alice).projects.create({ name: "Launch" });
  const { db, queries } = recordQueries();
  const send = (userId: string, body: string) =>
    commit(db, (tx) =>
      createMessagingService(tx, { userId, organizationId: fixture.orgA }).sendMessage(
        channel.id,
        body,
      ),
    );
  const content = (sent: { result: { id: string; threadId: string | null } }): RealtimeHint => ({
    audience: conversation,
    domain: "messaging",
    scope: "messages",
    messageId: sent.result.id,
    threadId: sent.result.threadId,
  });
  const plain = await send("alice", "plain");
  expect(plain.hints).toEqual([content(plain)]);
  const reply = await commit(db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA }).sendMessage(
      channel.id,
      "reply",
      plain.result.id,
    ),
  );
  expect(reply.hints).toEqual([
    {
      audience: conversation,
      domain: "messaging",
      scope: "messages",
      messageId: reply.result.id,
      threadId: plain.result.id,
    },
  ]);
  const joining = await send("bob", "joining");
  expect(joining.hints).toEqual([
    content(joining),
    { audience: conversation, domain: "messaging", scope: "members" },
    {
      audience: realtimeKeys.actor(fixture.orgA, fixture.bob),
      domain: "messaging",
      scope: "read",
      conversationId: channel.id,
    },
  ]);
  queries.length = 0;
  const mention = await send("alice", `@[person:${fixture.bob}]`);
  expect(mention.hints).toEqual(
    expect.arrayContaining([
      content(mention),
      { audience: realtimeKeys.actor(fixture.orgA, fixture.bob), domain: "notifications" as const },
      attentionHint("bob", fixture.orgA),
    ]),
  );
  expect(mention.hints).toHaveLength(3);
  expect(queries.filter((query) => /^select .* from "notifications"/i.test(query))).toEqual([]);
  const referenced = await send("alice", `@[project:${project.entityId}]`);
  expect(referenced.hints).toEqual([
    content(referenced),
    {
      audience: realtimeKeys.entity(fixture.orgA, project.entityId),
      domain: "records",
      entityType: "project",
      entityId: project.entityId,
      location: null,
      aspects: ["related", "activity"],
    },
  ]);
});

test("edits and deletions name the changed message and its thread, once per change", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const root = await service("alice").sendMessage(channel.id, "root");
  const reply = await service("alice").sendMessage(channel.id, "reply", root.id);
  const alice = (
    work: (chat: ReturnType<typeof createMessagingService>) => Promise<{ id: string }>,
  ) =>
    commit(fixture.db, (tx) =>
      work(createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA })),
    );
  const changed = (messageId: string, threadId: string | null): RealtimeHint => ({
    audience: realtimeKeys.conversation(channel.id),
    domain: "messaging",
    scope: "edits",
    messageId,
    threadId,
  });
  expect((await alice((chat) => chat.editMessage(reply.id, "edited"))).hints).toEqual([
    changed(reply.id, root.id),
  ]);
  expect((await alice((chat) => chat.deleteMessage(root.id))).hints).toEqual([
    changed(root.id, null),
  ]);
});

test("edits refresh related lists of the work referenced before and after, for its readers only", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const repos = fixture.forActor(fixture.alice);
  const before = await repos.projects.create({ name: "Before" });
  const after = await repos.projects.create({ name: "After" });
  const task = await repos.tasks.create({ projectEntityId: after.entityId, title: "Task" });
  const sent = await service("alice").sendMessage(channel.id, `@[project:${before.entityId}]`);
  const edited = await commit(fixture.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA }).editMessage(
      sent.id,
      `@[task:${task.entityId}]`,
    ),
  );
  expect(edited.hints).toEqual(
    expect.arrayContaining([
      {
        audience: realtimeKeys.entity(fixture.orgA, before.entityId),
        domain: "records",
        entityType: "project",
        entityId: before.entityId,
        location: null,
        aspects: ["related", "activity"],
      },
      {
        audience: realtimeKeys.entity(fixture.orgA, task.entityId),
        domain: "records",
        entityType: "task",
        entityId: task.entityId,
        location: after.entityId,
        aspects: ["related", "activity"],
      },
    ]),
  );
  expect(edited.hints.filter((hint) => hint.audience[0] === "organization")).toEqual([]);
});

test("message pages load summaries and batch call metadata after scope resolution", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const first = await service("alice").sendMessage(channel.id, "first");
  const second = await service("alice").sendMessage(channel.id, "second");
  const reply = await service("bob").sendMessage(channel.id, "reply", first.id);
  await service("alice").toggleReaction(first.id, "👍");
  await service("bob").toggleReaction(first.id, "👍");
  await service("bob").toggleReaction(second.id, "🎉");
  const { db, queries } = recordQueries();
  const chat = createMessagingService(db, { userId: "alice", organizationId: fixture.orgA });
  expect(await chat.listMessages(channel.id)).toMatchObject([
    { id: first.id, replyCount: 1, reactions: [{ emoji: "👍", count: 2, reacted: true }] },
    { id: second.id, replyCount: 0, reactions: [{ emoji: "🎉", count: 1, reacted: false }] },
  ]);
  expect(queries.length).toBeLessThanOrEqual(2);
  queries.length = 0;
  expect(await chat.listMessages(channel.id, first.id)).toMatchObject([
    { id: reply.id, replyCount: 0, reactions: [] },
  ]);
  expect(queries.length).toBeLessThanOrEqual(2);
  expect(queries.join("\n")).not.toContain('from "messaging_messages" "page_reply"');
  queries.length = 0;
  expect(
    await chat.listMessages(channel.id, first.id, { aroundMessageId: reply.id }),
  ).toMatchObject([{ id: reply.id, replyCount: 0, reactions: [] }]);
  expect(queries.length).toBeLessThanOrEqual(2);
  queries.length = 0;
  expect(await chat.listMessages(channel.id, first.id, { beforeMessageId: reply.id })).toEqual([]);
  expect(queries.length).toBeLessThanOrEqual(2);
  queries.length = 0;
  expect(
    await chat.listMessages(channel.id, undefined, { beforeMessageId: second.id }),
  ).toMatchObject([
    { id: first.id, replyCount: 1, reactions: [{ emoji: "👍", count: 2, reacted: true }] },
  ]);
  expect(queries.length).toBeLessThanOrEqual(2);
  queries.length = 0;
  const empty = await service("alice").createConversation({ kind: "channel", name: "empty" });
  expect(await chat.listMessages(empty.id)).toEqual([]);
  expect(queries.length).toBeLessThanOrEqual(2);
});

test("page attachments, reactions and replies aggregate without multiplying each other", async () => {
  const chat = service("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "attachments" });
  const files = await fixture.db
    .insert(storedFiles)
    .values(
      ["first.txt", "second.txt"].map<typeof storedFiles.$inferInsert>((filename) => ({
        id: crypto.randomUUID(),
        organizationId: fixture.orgA,
        uploadedBy: "alice",
        purpose: "file",
        filename,
        contentType: "text/plain",
        size: 6,
        objectKey: `objects/${crypto.randomUUID()}`,
        sha256: "a".repeat(64),
      })),
    )
    .returning();
  const root = await chat.sendMessage(
    channel.id,
    "root",
    undefined,
    undefined,
    files.map((file) => file.id),
  );
  await chat.toggleReaction(root.id, "👍");
  await service("bob").toggleReaction(root.id, "👍");
  await service("bob").toggleReaction(root.id, "🎉");
  await chat.sendMessage(channel.id, "one", root.id);
  const reply = await chat.sendMessage(channel.id, "two", root.id);
  await chat.deleteMessage(reply.id);
  const [view] = await chat.listMessages(channel.id);
  expect(view!.attachments).toEqual(root.attachments);
  expect(view!.replyCount).toBe(2);
  expect(view!.reactions).toHaveLength(2);
  expect(view!.reactions).toEqual(
    expect.arrayContaining([
      { emoji: "👍", count: 2, reacted: true },
      { emoji: "🎉", count: 1, reacted: false },
    ]),
  );
});

test("empty pages preserve access, thread and cursor validation", async () => {
  const chat = service("alice");
  const channel = await chat.createConversation({
    kind: "channel",
    name: "empty pages",
    private: true,
  });
  const root = await chat.sendMessage(channel.id, "root");
  expect(await chat.listMessages(channel.id, root.id)).toEqual([]);
  expect(await chat.listMessages(channel.id, undefined, { beforeMessageId: root.id })).toEqual([]);
  expect(await rejection(chat.listMessages(channel.id, crypto.randomUUID()))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(chat.listMessages(channel.id, root.id, { beforeMessageId: root.id })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(service("bob").listMessages(channel.id, crypto.randomUUID())),
  ).toBeInstanceOf(AccessDeniedError);
});

test("external authors follow the viewer organization for partner channel roots and replies", async () => {
  await fixture.db.update(user).set({ name: "Alice" }).where(eq(user.id, "outsider"));
  const channel = await service("alice").createConversation({
    kind: "channel",
    name: "partners",
    private: true,
    emails: ["outside@example.com"],
  });
  const internalRoot = await service("alice").sendMessage(channel.id, "Internal root");
  const externalRoot = await service("outsider", fixture.orgB).sendMessage(
    channel.id,
    "Partner root",
  );
  const internalReply = await service("alice").sendMessage(
    channel.id,
    "Internal reply",
    internalRoot.id,
  );
  const externalReply = await service("outsider", fixture.orgB).sendMessage(
    channel.id,
    "Partner reply",
    internalRoot.id,
  );
  for (const [viewer, organizationId, aliceExternal, outsiderExternal] of [
    ["alice", fixture.orgA, false, true],
    ["outsider", fixture.orgB, true, false],
  ] as const) {
    expect(await service(viewer, organizationId).listMessages(channel.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: internalRoot.id, authorExternal: aliceExternal }),
        expect.objectContaining({ id: externalRoot.id, authorExternal: outsiderExternal }),
      ]),
    );
    expect(await service(viewer, organizationId).listMessages(channel.id, internalRoot.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: internalReply.id, authorExternal: aliceExternal }),
        expect.objectContaining({ id: externalReply.id, authorExternal: outsiderExternal }),
      ]),
    );
  }
  expect(await rejection(service("bob").listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("external authors use current membership, not participant organization or author identity", async () => {
  const channel = await service("alice").createConversation({
    kind: "channel",
    name: "partners",
    emails: ["outside@example.com"],
  });
  const root = await service("outsider", fixture.orgB).sendMessage(channel.id, "Partner root");
  const reply = await service("outsider", fixture.orgB).sendMessage(
    channel.id,
    "Partner reply",
    root.id,
  );
  const assertExternal = async (authorExternal: boolean) => {
    expect(await service("alice").listMessages(channel.id)).toMatchObject([
      { id: root.id, authorExternal },
    ]);
    expect(await service("alice").listMessages(channel.id, root.id)).toMatchObject([
      { id: reply.id, authorExternal },
    ]);
  };
  await assertExternal(true);
  await fixture.db.insert(member).values({
    id: "outsider-a",
    userId: "outsider",
    organizationId: fixture.orgA,
  });
  await assertExternal(false);
  await fixture.db.delete(member).where(eq(member.id, "outsider-a"));
  await assertExternal(true);
});

test("a reply relies on the thread foreign key, not a root lookup, and fails before joining", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "replies" });
  const root = await service("alice").sendMessage(channel.id, "root");
  const reply = await service("alice").sendMessage(channel.id, "reply", root.id);
  const { db, queries } = recordQueries();
  const bob = createMessagingService(db, { userId: "bob", organizationId: fixture.orgA });
  await bob.sendMessage(channel.id, "a first reply", root.id);
  queries.length = 0;
  await bob.sendMessage(channel.id, "a second reply", root.id);
  expect(queries.length).toBeLessThanOrEqual(8);
  const other = await service("alice").createConversation({ kind: "channel", name: "elsewhere" });
  for (const threadId of [reply.id, root.id, crypto.randomUUID()]) {
    const error = await rejection(bob.sendMessage(other.id, "nested", threadId));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ message: "Thread must be a root message in this conversation." });
  }
  const joined = await fixture.db
    .select()
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, other.id),
        eq(messagingParticipants.actorEntityId, fixture.bob),
      ),
    );
  expect(joined).toEqual([]);
});

test("threads stay in their conversation and reference only roots, including raw SQL constraints", async () => {
  const a = await service("alice").createConversation({ kind: "channel", name: "a" });
  const b = await service("alice").createConversation({ kind: "channel", name: "b" });
  const root = await service("alice").sendMessage(a.id, "root");
  const reply = await service("alice").sendMessage(a.id, "reply", root.id);
  expect(await service("alice").listMessages(a.id)).toMatchObject([{ id: root.id, replyCount: 1 }]);
  expect(await service("alice").listMessages(a.id, root.id)).toMatchObject([
    { id: reply.id, threadId: root.id },
  ]);
  expect(
    await rejection(service("alice").sendMessage(b.id, "wrong conversation", root.id)),
  ).toBeInstanceOf(ValidationError);
  expect(await rejection(service("alice").sendMessage(a.id, "nested", reply.id))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(
      fixture.db
        .insert(messagingMessages)
        .values({
          conversationId: b.id,
          authorActorEntityId: fixture.alice,
          authorOrganizationId: fixture.orgA,
          body: "bad",
          threadId: root.id,
        })
        .execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  expect(
    await rejection(
      fixture.db
        .insert(messagingMessages)
        .values({
          conversationId: a.id,
          authorActorEntityId: fixture.alice,
          authorOrganizationId: fixture.orgA,
          body: "bad",
          threadId: reply.id,
        })
        .execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
});

test("a reaction to a reply names the reply's thread, so only that thread refreshes", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const root = await service("alice").sendMessage(channel.id, "root");
  const reply = await service("alice").sendMessage(channel.id, "reply", root.id);
  const reacted = await commit(fixture.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: fixture.orgA }).toggleReaction(
      reply.id,
      "👍",
    ),
  );
  expect(reacted.hints).toEqual([
    {
      audience: realtimeKeys.conversation(channel.id),
      domain: "messaging",
      scope: "reactions",
      messageId: reply.id,
      threadId: root.id,
      actorId: fixture.alice,
      emoji: "\u{1F44D}",
    },
  ]);
});

test("reactions aggregate per emoji, toggle per user and reject inaccessible messages", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "general" });
  const message = await service("alice").sendMessage(channel.id, "hello");
  const contentOnly = (actorId: string): RealtimeHint[] => [
    {
      audience: realtimeKeys.conversation(channel.id),
      domain: "messaging",
      scope: "reactions",
      messageId: message.id,
      threadId: null,
      actorId,
      emoji: "\u{1F44D}",
    },
  ];
  const toggle = (userId: string) =>
    commit(fixture.db, (tx) =>
      createMessagingService(tx, { userId, organizationId: fixture.orgA }).toggleReaction(
        message.id,
        "👍",
      ),
    );
  expect(await toggle("alice")).toMatchObject({
    result: { active: true },
    hints: contentOnly(fixture.alice),
  });
  expect((await toggle("bob")).hints).toEqual([
    ...contentOnly(fixture.bob),
    { audience: realtimeKeys.conversation(channel.id), domain: "messaging", scope: "members" },
    {
      audience: realtimeKeys.actor(fixture.orgA, fixture.bob),
      domain: "messaging",
      scope: "read",
      conversationId: channel.id,
    },
    { audience: realtimeKeys.actor(fixture.orgA, fixture.alice), domain: "notifications" },
    attentionHint("alice", fixture.orgA),
  ]);
  expect((await service("alice").listMessages(channel.id))[0]?.reactions).toEqual([
    { emoji: "👍", count: 2, reacted: true },
  ]);
  expect(await toggle("alice")).toMatchObject({
    result: { active: false },
    hints: contentOnly(fixture.alice),
  });
  expect(await rejection(service("alice").toggleReaction(message.id, "  "))).toBeInstanceOf(
    ValidationError,
  );
  expect((await service("alice").listMessages(channel.id))[0]?.reactions).toEqual([
    { emoji: "👍", count: 1, reacted: false },
  ]);
  expect(
    await rejection(service("outsider", fixture.orgB).toggleReaction(message.id, "👍")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      fixture.db
        .insert(messagingReactions)
        .values({
          conversationId: crypto.randomUUID(),
          messageId: message.id,
          actorEntityId: fixture.alice,
          emoji: "👍",
        })
        .execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
});

test("a toggle returns its message's reactions as a page shows them, in fewer statements", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "summary" });
  const message = await service("alice").sendMessage(channel.id, "react");
  await service("bob").toggleReaction(message.id, "👍");
  await service("bob").toggleReaction(message.id, "🎉");
  const { db, queries } = recordQueries();
  const alice = createMessagingService(db, { userId: "alice", organizationId: fixture.orgA });
  const shown = async () =>
    ((await service("alice").listMessages(channel.id))[0]?.reactions ?? []).toSorted((a, b) =>
      a.emoji.localeCompare(b.emoji),
    );
  const sorted = <T extends { emoji: string }>(reactions: T[]) =>
    reactions.toSorted((a, b) => a.emoji.localeCompare(b.emoji));
  await alice.toggleReaction(message.id, "❤️");
  queries.length = 0;
  const added = await alice.toggleReaction(message.id, "👍");
  expect(queries.length).toBeLessThanOrEqual(5);
  expect(added.active).toBe(true);
  const afterAdd = sorted(added.reactions);
  expect(afterAdd).toEqual(await shown());
  expect(afterAdd).toContainEqual({ emoji: "👍", count: 2, reacted: true });
  queries.length = 0;
  const removed = await alice.toggleReaction(message.id, "👍");
  expect(queries.length).toBeLessThanOrEqual(4);
  expect(removed.active).toBe(false);
  const afterRemove = sorted(removed.reactions);
  expect(afterRemove).toEqual(await shown());
  expect(afterRemove).toContainEqual({ emoji: "👍", count: 1, reacted: false });
  expect(
    sorted((await alice.toggleReaction(message.id, "❤️")).reactions).map(({ emoji }) => emoji),
  ).toEqual(["🎉", "👍"].toSorted((a, b) => a.localeCompare(b)));
});

test("concurrent toggles serialize and leave no duplicate reactions", async () => {
  const channel = await service("alice").createConversation({
    kind: "channel",
    name: "concurrent",
  });
  const message = await service("alice").sendMessage(channel.id, "toggle");
  const results = await Promise.all([
    service("alice").toggleReaction(message.id, "👍"),
    service("alice").toggleReaction(message.id, "👍"),
  ]);
  expect(results.map((result) => result.active).sort((a, b) => Number(a) - Number(b))).toEqual([
    false,
    true,
  ]);
  expect((await service("alice").listMessages(channel.id))[0]?.reactions).toEqual([]);
});

test("a message needs text or an attachment and fits the body limit, on send and on edit", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "rules" });
  const chat = service("alice");
  const tooLong = "x".repeat(messagingLimits.body + 1);
  for (const body of ["", "   ", tooLong])
    expect(await rejection(chat.sendMessage(channel.id, body))).toBeInstanceOf(ValidationError);
  const sent = await chat.sendMessage(channel.id, "hello");
  for (const body of ["", "   ", tooLong])
    expect(await rejection(chat.editMessage(sent.id, body))).toBeInstanceOf(ValidationError);
  const rows = await fixture.db
    .select({ body: messagingMessages.body })
    .from(messagingMessages)
    .where(eq(messagingMessages.conversationId, channel.id));
  expect(rows).toEqual([{ body: "hello" }]);
});

test("authors and reactors become participants of the conversation", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "open" });
  const message = await service("alice").sendMessage(channel.id, "hello");
  const participant = async (actorEntityId: string) =>
    (
      await fixture.db
        .select({ leftAt: messagingParticipants.leftAt })
        .from(messagingParticipants)
        .where(
          and(
            eq(messagingParticipants.conversationId, channel.id),
            eq(messagingParticipants.actorEntityId, actorEntityId),
          ),
        )
    )[0];
  expect(await participant(fixture.bob)).toBeUndefined();
  await service("bob").toggleReaction(message.id, "👍");
  expect(await participant(fixture.bob)).toEqual({ leftAt: null });
  await service("bob").leaveConversation(channel.id);
  await service("bob").sendMessage(channel.id, "back");
  expect(await participant(fixture.bob)).toEqual({ leftAt: null });
  expect(
    await rejection(service("outsider", fixture.orgB).sendMessage(channel.id, "hi")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await participant(fixture.outsider)).toBeUndefined();
});

test("the host's thread page carries only message IDs and times, under the page's access rule", async () => {
  const channel = await service("alice").createConversation({ kind: "channel", name: "host" });
  const root = await service("alice").sendMessage(channel.id, "root");
  await service("alice").sendMessage(channel.id, "first", root.id);
  await service("alice").sendMessage(channel.id, "second", root.id);
  const page = await service("alice").listMessages(channel.id, root.id);
  expect(await service("alice").listMessageTimes(channel.id, root.id)).toEqual(
    page.map(({ id, createdAt }) => ({ id, createdAt })),
  );
  expect(
    await rejection(service("alice").listMessageTimes(channel.id, page[0]!.id)),
  ).toBeInstanceOf(ValidationError);
  const outsider = createMessagingService(fixture.db, {
    userId: "outsider",
    organizationId: fixture.orgB,
  });
  expect(await rejection(outsider.listMessageTimes(channel.id, root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});
