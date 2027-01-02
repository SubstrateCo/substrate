import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { notifications } from "../../notifications/schema";
import { messagingMessages } from "../schema";
import { createMessagingService } from "../service";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const reads = () => createMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
const mark = (
  conversationId: string,
  messageId: string,
  options?: { threadId?: string; viewing?: boolean; renewal?: boolean },
) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
      conversationId,
      messageId,
      options,
    ),
  );
const send = (conversationId: string, body: string, threadId?: string) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).sendMessage(
      conversationId,
      body,
      threadId,
    ),
  );
const alertFor = (organizationId: string, actorId: string): RealtimeHint => ({
  audience: realtimeKeys.actor(organizationId, actorId),
  domain: "notifications",
});
const bobAlert = () => alertFor(f.orgA, f.bob);
const noticeFor = async (messageId: string, recipient: string) => {
  const [notice] = await f.db
    .select({ readAt: notifications.readAt })
    .from(notifications)
    .where(
      and(
        eq(notifications.messageId, messageId),
        eq(notifications.recipientActorEntityId, recipient),
      ),
    );
  return notice;
};

test("a reader viewing the timeline reads new messages as they arrive, without an alert", async () => {
  const group = await f
    .messaging("alice")
    .createConversation({ kind: "group", emails: ["bob@example.com", "outside@example.com"] });
  const first = (await send(group.id, "first")).result;
  await mark(group.id, first.id, { viewing: true });
  const seen = await send(group.id, "while Bob looks");
  expect(seen.hints).not.toContainEqual(bobAlert());
  expect((await noticeFor(seen.result.id, f.bob))?.readAt).toBeInstanceOf(Date);
  expect(seen.hints).toContainEqual(alertFor(f.orgB, f.outsider));
  expect(await noticeFor(seen.result.id, f.outsider)).toEqual({ readAt: null });
  expect(await reads().unreadCounts()).toEqual([]);
  await f.messaging("bob").sendMessage(group.id, "joining the thread", first.id);
  const reply = await send(group.id, "in the thread", first.id);
  expect(reply.hints).toContainEqual(bobAlert());
  expect(await reads().unreadCounts()).toMatchObject([{ unreadReplyThreadIds: [first.id] }]);
  await mark(group.id, seen.result.id, { viewing: false });
  const afterLeaving = await send(group.id, "after Bob left");
  expect(afterLeaving.hints).toContainEqual(bobAlert());
  await mark(group.id, afterLeaving.result.id, { viewing: true });
  await f.db
    .update(messagingReadPositions)
    .set({ viewingUntil: new Date(Date.now() - 1000) })
    .where(eq(messagingReadPositions.actorEntityId, f.bob));
  const afterLapse = await send(group.id, "after the lease lapsed");
  expect(afterLapse.hints).toContainEqual(bobAlert());
  expect(await reads().unreadCounts()).toMatchObject([
    { firstUnreadMessageId: afterLapse.result.id },
  ]);
});

test("a reader viewing a thread reads its replies as they arrive, not the timeline", async () => {
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = (await send(dm.id, "root")).result;
  await mark(dm.id, root.id);
  await mark(dm.id, root.id, { threadId: root.id, viewing: true });
  const reply = await send(dm.id, "reply", root.id);
  expect(reply.hints).not.toContainEqual(bobAlert());
  expect(await reads().unreadCounts()).toEqual([]);
  const elsewhere = await send(dm.id, "in the timeline");
  expect(elsewhere.hints).toContainEqual(bobAlert());
  expect(await reads().unreadCounts()).toMatchObject([
    { firstUnreadMessageId: elsewhere.result.id, unreadReplyThreadIds: [] },
  ]);
});

test("a new arrival in a viewed thread does not read older messages moved into it", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await f.messaging("bob").sendMessage(dm.id, "Destination");
  const moved = await alice.sendMessage(dm.id, "Unread timeline message");
  const seen = await alice.sendMessage(dm.id, "Already read", root.id);
  const newer = await alice.sendMessage(dm.id, "Another timeline message");
  await mark(dm.id, seen.id, { threadId: root.id, viewing: true });
  await alice.moveThread(moved.id, dm.id, root.id);
  await alice.moveThread(newer.id, dm.id, root.id);
  await send(dm.id, "New arrival", root.id);

  expect(new Set(await reads().unreadMessageIds())).toEqual(new Set([moved.id, newer.id]));
  expect(await noticeFor(moved.id, f.bob)).toEqual({ readAt: null });
  await mark(dm.id, newer.id, { threadId: root.id });
  expect(await reads().unreadCounts()).toEqual([]);
  expect((await noticeFor(moved.id, f.bob))?.readAt).toBeInstanceOf(Date);
});

test("a read that renews its viewing lease combines authorization and the position write", async () => {
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = (await send(dm.id, "first")).result;
  const renew = () =>
    commit(f.db, (tx) =>
      createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
        dm.id,
        first.id,
        { viewing: true },
      ),
    );
  expect((await renew()).result).toEqual({ read: true, moved: true, cleared: true });
  const measured = await measureDatabaseWork(renew);
  expect(measured.result.result).toEqual({ read: true, moved: false, cleared: false });
  expect(measured.statements).toBeLessThanOrEqual(5);
  const [position] = await f.db
    .select({ viewingUntil: messagingReadPositions.viewingUntil })
    .from(messagingReadPositions)
    .where(eq(messagingReadPositions.actorEntityId, f.bob));
  expect(position!.viewingUntil!.getTime()).toBeGreaterThan(Date.now());
});

test("an author viewing the timeline or a thread reads their own message as they send it", async () => {
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = (await send(dm.id, "first")).result;
  const bobSends = (body: string, threadId?: string) =>
    commit(f.db, (tx) =>
      createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).sendMessage(
        dm.id,
        body,
        threadId,
      ),
    );
  await mark(dm.id, first.id, { viewing: true });
  const own = await bobSends("mine");
  expect(own.hints).not.toContainEqual(bobAlert());
  expect(await noticeFor(own.result.id, f.bob)).toBeUndefined();
  const renewed = await mark(dm.id, own.result.id, { viewing: true, renewal: true });
  expect(renewed.result).toEqual({ read: true, moved: false, cleared: false });
  expect(renewed.hints).toEqual([]);
  await mark(dm.id, first.id, { threadId: first.id, viewing: true });
  const reply = await bobSends("my reply", first.id);
  expect(reply.hints).not.toContainEqual(bobAlert());
  expect(await noticeFor(reply.result.id, f.bob)).toBeUndefined();
  const inThread = await mark(dm.id, reply.result.id, { viewing: true, renewal: true });
  expect(inThread.result.moved).toBe(false);
  expect(own.hints).toContainEqual(alertFor(f.orgA, f.alice));
  expect(await noticeFor(own.result.id, f.alice)).toEqual({ readAt: null });
  expect(reply.hints).toContainEqual(alertFor(f.orgA, f.alice));
  expect(await noticeFor(reply.result.id, f.alice)).toEqual({ readAt: null });
});

test("a renewal that does not move the position leaves notifications alone", async () => {
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = (await send(dm.id, "first")).result;
  const { db, queries } = recordQueries();
  const read = (renewal?: boolean) =>
    commit(db, (tx) =>
      createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
        dm.id,
        first.id,
        { viewing: true, renewal },
      ),
    );
  expect((await read()).result).toEqual({ read: true, moved: true, cleared: true });
  queries.length = 0;
  const renewed = await measureDatabaseWork(() => read(true));
  expect(renewed.result.result).toEqual({ read: true, moved: false, cleared: false });
  expect(queries.join("\n")).not.toContain('"notifications"');
  expect(renewed.statements).toBeLessThanOrEqual(4);
  const [position] = await f.db
    .select({ viewingUntil: messagingReadPositions.viewingUntil })
    .from(messagingReadPositions)
    .where(eq(messagingReadPositions.actorEntityId, f.bob));
  expect(position!.viewingUntil!.getTime()).toBeGreaterThan(Date.now());
  const second = (await send(dm.id, "second")).result;
  await f.db
    .update(messagingReadPositions)
    .set({ viewingUntil: null })
    .where(eq(messagingReadPositions.actorEntityId, f.bob));
  const third = (await send(dm.id, "third")).result;
  expect((await noticeFor(third.id, f.bob))?.readAt).toBeNull();
  const moved = await commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).markRead(
      dm.id,
      third.id,
      { viewing: true, renewal: true },
    ),
  );
  expect(moved.result).toEqual({ read: true, moved: true, cleared: true });
  expect((await noticeFor(second.id, f.bob))?.readAt).toBeInstanceOf(Date);
  expect((await noticeFor(third.id, f.bob))?.readAt).toBeInstanceOf(Date);
});

test("timeline and inferred thread reads preserve leases and the UUID ordering at equal times", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "root");
  const other = await alice.sendMessage(dm.id, "another root");
  const replies = [
    await alice.sendMessage(dm.id, "one reply", root.id),
    await alice.sendMessage(dm.id, "another reply", root.id),
  ];
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
    .where(eq(messagingMessages.conversationId, dm.id));
  for (const { messages, table } of [
    { messages: [root, other], table: messagingReadPositions },
    { messages: replies, table: messagingThreadReadPositions },
  ]) {
    const [older, newer] = messages.toSorted((a, b) => (a.id < b.id ? -1 : 1));
    expect((await mark(dm.id, older!.id)).result.moved).toBe(true);
    expect((await mark(dm.id, newer!.id, { viewing: true })).result.moved).toBe(true);
    const position = async () =>
      (
        await f.db
          .select({ messageId: table.messageId, viewingUntil: table.viewingUntil })
          .from(table)
          .where(eq(table.actorEntityId, f.bob))
      )[0]!;
    const active = await position();
    expect(active.viewingUntil!.getTime() - Date.now()).toBeGreaterThan(40_000);
    expect(active.viewingUntil!.getTime() - Date.now()).toBeLessThanOrEqual(45_000);
    expect((await mark(dm.id, older!.id)).result.moved).toBe(false);
    expect(await position()).toEqual(active);
    expect((await mark(dm.id, newer!.id)).result.moved).toBe(false);
    expect(await position()).toEqual(active);
    await mark(dm.id, older!.id, { viewing: false });
    expect(await position()).toEqual({ messageId: newer!.id, viewingUntil: null });
    expect((await mark(dm.id, older!.id, { viewing: true })).result.moved).toBe(false);
    expect((await position()).messageId).toBe(newer!.id);
    expect((await position()).viewingUntil!.getTime() - Date.now()).toBeGreaterThan(40_000);
    await f.db
      .update(notifications)
      .set({ readAt: null })
      .where(
        and(
          eq(notifications.messageId, newer!.id),
          eq(notifications.recipientActorEntityId, f.bob),
        ),
      );
    expect((await mark(dm.id, newer!.id, { viewing: false })).result).toEqual({
      read: true,
      moved: false,
      cleared: true,
    });
    expect(await position()).toEqual({ messageId: newer!.id, viewingUntil: null });
  }
});

test("an unchanged read clears notifications committed while its position write waited", async () => {
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(dm.id, "seen");
  await mark(dm.id, message.id);
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const holder = f.db.transaction(async (tx) => {
    await tx
      .update(messagingReadPositions)
      .set({ viewingUntil: null })
      .where(eq(messagingReadPositions.actorEntityId, f.bob));
    await tx
      .update(notifications)
      .set({ readAt: null })
      .where(
        and(
          eq(notifications.messageId, message.id),
          eq(notifications.recipientActorEntityId, f.bob),
        ),
      );
    held.resolve();
    await release.promise;
  });
  await held.promise;
  const started = Promise.withResolvers<number>();
  const reader = f.db.transaction(async (tx) => {
    const [backend] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    started.resolve(backend!.pid);
    return createMessagingService(tx, {
      userId: "bob",
      organizationId: f.orgA,
    }).markRead(dm.id, message.id, { viewing: false });
  });
  const settled = Promise.allSettled([holder, reader]);
  try {
    const pid = await started.promise;
    let blocked = false;
    const deadline = Date.now() + 2_000;
    while (!blocked && Date.now() < deadline) {
      const [row] = await f.db.execute<{ blocked: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE pid = ${pid} AND wait_event_type = 'Lock') AS blocked
      `);
      blocked = row!.blocked;
      if (!blocked) await Bun.sleep(5);
    }
    expect(blocked).toBe(true);
  } finally {
    release.resolve();
    await settled;
  }
  expect(await reader).toEqual({ read: true, moved: false, cleared: true });
  expect((await noticeFor(message.id, f.bob))?.readAt).toBeInstanceOf(Date);
});
