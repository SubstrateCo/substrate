import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { createRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { notificationWorkspacePreferences } from "../preferences/preferences.schema";
import { notifications } from "../schema";
import { createFeedService } from "../service";
import { createPushDeliveryRepository, PushPersistenceError } from "./delivery-repository";
import { claimPushes, finishPush, loadPushDelivery, pushAttemptLimit } from "./push";
import { pushSubscriptions } from "./push.schema";
import { expect, test } from "bun:test";
import { eq, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

const f = setupDatabase();
const webURL = "https://app.example.com/";
const keys = { p256dh: "BPublicKey", auth: "secret" };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;

async function signIn(userId: string, id = `${userId}-session`, expiresIn = 60 * 60_000) {
  await f.db.insert(session).values({
    id,
    userId,
    token: `${id}-token`,
    expiresAt: new Date(Date.now() + expiresIn),
  });
  return id;
}
const push = async (userId: string) =>
  (await createRepositories(f.db).forOwnerSession({ userId })).push;

async function messageBob() {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const sent = await alice.sendMessage(dm.id, "Ready to ship");
  return { dm, sent };
}

test("one claim per queue retires only due stale work and still finds the next alert", async () => {
  const { dm } = await messageBob();
  const alice = f.messaging("alice");
  await alice.sendMessage(dm.id, "Second");
  await f.db
    .update(notifications)
    .set({ readAt: sql`now()`, pushDueAt: sql`now() - interval '1 minute'` });
  const last = await alice.sendMessage(dm.id, "Third");
  const [live] = await f.db
    .select()
    .from(notifications)
    .where(eq(notifications.messageId, last.id));
  const measured = await measureDatabaseWork(() => claimPushes(f.db, 1));
  expect(measured.result).toMatchObject([{ id: live!.id, attempt: 1 }]);
  expect(measured.statements).toBe(1);
  const pending = await f.db.select().from(notifications);
  expect(pending.filter((row) => row.readAt && row.pushDueAt)).toHaveLength(1);
  const empty = await measureDatabaseWork(() => claimPushes(f.db, 1));
  expect(empty.result).toEqual([]);
  expect(empty.statements).toBe(2);
  expect((await f.db.select().from(notifications)).filter((row) => row.pushDueAt)).toMatchObject([
    { id: live!.id, pushAttempts: 1 },
  ]);
});

test("reading a message cancels an in-flight push even if a retry arrives later", async () => {
  const { dm, sent } = await messageBob();
  const [claimed] = await claimPushes(f.db);
  await f.messaging("bob").markRead(dm.id, sent.id);
  const repository = createPushDeliveryRepository(f.db, webURL);
  expect(await Effect.runPromise(repository.finish(claimed!, true))).toBeUndefined();
  const [row] = await f.db.select().from(notifications).where(eq(notifications.id, claimed!.id));
  expect(row!.readAt).not.toBeNull();
  expect(row!.pushDueAt).toBeNull();
});

test("marking a group unread again cannot redeliver canceled alerts", async () => {
  await messageBob();
  const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  const [group] = (await feed.groups({ limit: 1, filter: "unread" })).items;
  const target = { groupKey: group!.groupKey, through: group!.newestCursor };
  await feed.markGroupRead(target);
  await feed.markGroupRead({ ...target, read: false });
  expect(await feed.hasUnread()).toBe(true);
  expect(await claimPushes(f.db)).toEqual([]);
});

test("a new unread notification is claimed for one push attempt at a time", async () => {
  const { sent } = await messageBob();
  const [claimed, ...rest] = await claimPushes(f.db);
  expect(rest).toEqual([]);
  expect(claimed).toMatchObject({ attempt: 1, organizationId: f.orgA, userId: "bob" });
  const [row] = await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id));
  expect(row!.id).toBe(claimed!.id);
  expect(await claimPushes(f.db)).toEqual([]);
});

test("a competing worker skips an uncommitted claim and takes the next push", async () => {
  const { dm } = await messageBob();
  await f.messaging("alice").sendMessage(dm.id, "Another push");
  await f.db.transaction(async (tx) => {
    const [first] = await claimPushes(tx, 1);
    const other = await f.db.transaction(async (worker) => {
      await worker.execute(sql`SET LOCAL lock_timeout = '1s'`);
      return claimPushes(worker, 1);
    });
    expect(other).toMatchObject([{ attempt: 1 }]);
    expect(other[0]!.id).not.toBe(first!.id);
  });
  expect(await claimPushes(f.db)).toEqual([]);
});

test("a delivery is read as the recipient sees it and goes to their live sessions only", async () => {
  const { dm, sent } = await messageBob();
  const live = await signIn("bob");
  const expired = await signIn("bob", "bob-old", -60_000);
  await (await push("bob")).save(live, { endpoint: endpoint("live"), keys });
  await (await push("bob")).save(expired, { endpoint: endpoint("expired"), keys });
  const [claimed] = await claimPushes(f.db);
  const delivery = await loadPushDelivery(f.db, claimed!, webURL);
  expect(delivery).toEqual({
    payload: {
      id: claimed!.id,
      kind: "message",
      title: "New direct message",
      body: "",
      url: `${webURL}messages?workspaceId=${f.orgA}&conversationId=${dm.id}&messageId=${sent.id}&messageView=auto`,
      tag: `conversation:${dm.id}`,
    },
    urgency: "normal",
    subscriptions: [{ endpoint: endpoint("live"), ...keys }],
  });
});

test("tray refresh returns only the caller's still unread, accessible notifications", async () => {
  await messageBob();
  const [claimed] = await claimPushes(f.db);
  const ids = [claimed!.id];
  const bob = await push("bob");
  expect(await (await push("alice")).visible(ids, webURL)).toEqual([]);
  expect(await bob.visible(ids, webURL)).toMatchObject([
    { id: claimed!.id, title: "New direct message", body: "" },
  ]);
  await f.db.update(notifications).set({ readAt: sql`now()` });
  expect(await bob.visible(ids, webURL)).toEqual([]);
});

test("muted, read and expired notifications send nothing", async () => {
  await messageBob();
  await (await push("bob")).save(await signIn("bob"), { endpoint: endpoint("bob"), keys });
  await f.db.insert(notificationWorkspacePreferences).values({
    organizationId: f.orgA,
    userId: "bob",
    mutedUntil: new Date(Date.now() + 60 * 60_000),
  });
  const [muted] = await claimPushes(f.db);
  expect(await loadPushDelivery(f.db, muted!, webURL)).toBeNull();

  await f.db.update(notifications).set({ pushDueAt: sql`now()`, readAt: sql`now()` });
  expect(await claimPushes(f.db)).toEqual([]);
  await f.db.update(notifications).set({
    readAt: null,
    pushDueAt: sql`now()`,
    createdAt: sql`now() - interval '16 minutes'`,
  });
  expect(await claimPushes(f.db)).toEqual([]);
  expect((await f.db.select().from(notifications))[0]!.pushDueAt).toBeNull();
});

test("a failed attempt retries later until the attempt limit, and a stale finish changes nothing", async () => {
  await messageBob();
  const [first] = await claimPushes(f.db);
  await finishPush(f.db, first!, true);
  const [retrying] = await f.db.select().from(notifications);
  expect(retrying!.pushDueAt!.getTime()).toBeGreaterThan(Date.now());

  await f.db.update(notifications).set({ pushDueAt: sql`now()` });
  const [second] = await claimPushes(f.db);
  await finishPush(f.db, first!, false);
  expect((await f.db.select().from(notifications))[0]!.pushDueAt).not.toBeNull();
  await f.db.update(notifications).set({ pushAttempts: pushAttemptLimit });
  await finishPush(f.db, { ...second!, attempt: pushAttemptLimit }, true);
  expect((await f.db.select().from(notifications))[0]!.pushDueAt).toBeNull();
});

test("a browser belongs to the last account that saved it, and signing out removes it", async () => {
  const bobSession = await signIn("bob");
  const aliceSession = await signIn("alice");
  await (await push("bob")).save(bobSession, { endpoint: endpoint("shared"), keys });
  await (await push("alice")).save(aliceSession, { endpoint: endpoint("shared"), keys });
  expect(await f.db.select({ userId: pushSubscriptions.userId }).from(pushSubscriptions)).toEqual([
    { userId: "alice" },
  ]);
  await (await push("bob")).remove(endpoint("shared"));
  expect(await f.db.select().from(pushSubscriptions)).toHaveLength(1);
  expect(
    await rejection((await push("bob")).save(aliceSession, { endpoint: endpoint("x"), keys })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.delete(session).where(eq(session.id, aliceSession));
  expect(await f.db.select().from(pushSubscriptions)).toEqual([]);
});

test("a deferred first attempt cannot settle the next first attempt", async () => {
  await messageBob();
  await (await push("bob")).save(await signIn("bob"), { endpoint: endpoint("live"), keys });
  const repository = createPushDeliveryRepository(f.db, webURL, async () => true);
  const [first] = await claimPushes(f.db);
  await Effect.runPromise(repository.load(first!));
  await f.db.update(notifications).set({ pushDueAt: sql`now()` });
  const [next] = await claimPushes(f.db);
  expect(next!.attempt).toBe(1);
  await finishPush(f.db, first!, false);
  expect(await finishPush(f.db, next!, true)).toBeGreaterThan(Date.now());
});

test("desktop grace is bounded by creation time and a read cancels the deferred push", async () => {
  const { dm } = await messageBob();
  await (await push("bob")).save(await signIn("bob"), { endpoint: endpoint("live"), keys });
  const repository = createPushDeliveryRepository(f.db, webURL, async (userId) => userId === "bob");
  const [claimed] = await claimPushes(f.db);
  const result = await Effect.runPromise(repository.load(claimed!));
  const [stored] = await f.db.select().from(notifications);
  expect(result).toEqual({ deferredUntil: stored!.createdAt.getTime() + 8000 });
  expect(stored!.pushAttempts).toBe(0);
  expect(await claimPushes(f.db)).toEqual([]);
  await f.db.update(notifications).set({ readAt: sql`now()`, pushDueAt: sql`now()` });
  expect(await claimPushes(f.db)).toEqual([]);
  await f.messaging("alice").sendMessage(dm.id, "Still unread");
  await f.db.update(notifications).set({ createdAt: sql`now() - interval '9 seconds'` });
  const [late] = await claimPushes(f.db);
  expect(await Effect.runPromise(repository.load(late!))).toMatchObject({
    payload: { id: late!.id },
  });
});

test("the Effect retry deadline matches the stored due time and stops at the attempt limit", async () => {
  await messageBob();
  const repository = createPushDeliveryRepository(f.db, webURL);
  const [claimed] = await Effect.runPromise(repository.claim());
  const now = Date.now() + 10_000;
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      expect(yield* repository.finish(claimed!, true)).toBe(now + 60_000);
      const [stored] = yield* Effect.promise(() => f.db.select().from(notifications));
      expect(stored!.pushDueAt!.getTime()).toBe(now + 60_000);
      yield* Effect.promise(() =>
        f.db
          .update(notifications)
          .set({ pushAttempts: pushAttemptLimit - 1, pushDueAt: sql`now()` }),
      );
      const [last] = yield* repository.claim();
      expect(yield* repository.finish(last!, true)).toBeUndefined();
      const [finished] = yield* Effect.promise(() => f.db.select().from(notifications));
      expect(finished!.pushDueAt).toBeNull();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("a PostgreSQL failure becomes a typed push persistence failure", async () => {
  const db = new Proxy(f.db, {
    get(target, property: keyof DatabaseExecutor) {
      if (property !== "delete") return target[property];
      return (table: typeof pushSubscriptions) => ({
        where: () => target.delete(table).where(sql`missing_push_column IS NULL`),
      });
    },
  });
  const error = await Effect.runPromise(
    Effect.flip(createPushDeliveryRepository(db, webURL).forget(endpoint("bob"))),
  );
  expect(error).toBeInstanceOf(PushPersistenceError);
  expect(error.operation).toBe("forget");
  expect(error.cause).toBeDefined();
});

test.each([TypeError, ReferenceError])(
  "a %s at the persistence boundary remains a defect",
  async (ErrorConstructor) => {
    const cause = new ErrorConstructor("unexpected implementation error");
    const db = new Proxy(f.db, {
      get(target, property: keyof DatabaseExecutor) {
        if (property !== "delete") return target[property];
        return () => {
          throw cause;
        };
      },
    });
    const failure = await Effect.runPromise(
      Effect.result(createPushDeliveryRepository(db, webURL).forget(endpoint("bob"))),
    ).catch((error) => error);
    expect(failure).toBe(cause);
  },
);

test("interruption waits for a subscription removal to settle", async () => {
  await (await push("bob")).save(await signIn("bob"), { endpoint: endpoint("bob"), keys });
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const db = new Proxy(f.db, {
    get(target, property: keyof DatabaseExecutor) {
      if (property !== "delete") return target[property];
      return (table: typeof pushSubscriptions) => ({
        where: async (condition: SQL | undefined) => {
          entered.resolve();
          await release.promise;
          return target.delete(table).where(condition);
        },
      });
    },
  });
  const controller = new AbortController();
  let settled = false;
  let continued = false;
  const pending = Effect.runPromise(
    createPushDeliveryRepository(db, webURL)
      .forget(endpoint("bob"))
      .pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            continued = true;
          }),
        ),
      ),
    { signal: controller.signal },
  ).then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  try {
    await entered.promise;
    controller.abort();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    expect(await f.db.select().from(pushSubscriptions)).toHaveLength(1);
  } finally {
    release.resolve();
    await pending;
  }
  expect(settled).toBe(true);
  expect(continued).toBe(false);
  expect(await f.db.select().from(pushSubscriptions)).toEqual([]);
});
