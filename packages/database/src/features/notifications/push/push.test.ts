import { session } from "../../../core/authentication/schema";
import { AccessDeniedError } from "../../../errors";
import { createRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { accountAttention } from "../../attention/summary";
import { notificationWorkspacePreferences } from "../preferences/preferences.schema";
import { notifications } from "../schema";
import {
  claimPushes,
  finishPush,
  forgetNativePushDevice,
  loadPushDelivery,
  pushAttemptLimit,
} from "./push";
import { nativePushDevices, pushSubscriptions } from "./push.schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const webURL = "https://app.example.com/";
const keys = { p256dh: "BPublicKey", auth: "secret" };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const device = (name: string) => ({
  provider: "expo" as const,
  token: `ExponentPushToken[${name}]`,
  platform: "ios" as const,
});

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
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const sent = await alice.sendMessage(dm.id, "Ready to ship");
  return { dm, sent };
}

test("a new unread notification is claimed for one push attempt at a time", async () => {
  const { sent } = await messageBob();
  const [claimed, ...rest] = await claimPushes(f.db);
  expect(rest).toEqual([]);
  expect(claimed).toMatchObject({ attempt: 1, organizationId: f.orgA, userId: "bob" });
  const [row] = await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id));
  expect(row!.id).toBe(claimed!.id);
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
      title: "New message",
      body: "Open Substrate to see it.",
      url: `${webURL}messages?workspaceId=${f.orgA}&conversationId=${dm.id}&messageId=${sent.id}`,
      tag: `conversation:${dm.id}`,
    },
    urgency: "normal",
    targets: [{ kind: "web", endpoint: endpoint("live"), ...keys }],
    badge: null,
  });
});

test("a native device receives the push with the account's attention count as its badge", async () => {
  await messageBob();
  await (await push("bob")).saveDevice(await signIn("bob"), device("phone"));
  await (await push("bob")).saveDevice(await signIn("bob", "bob-old", -60_000), device("old"));
  const [claimed] = await claimPushes(f.db);
  const delivery = await loadPushDelivery(f.db, claimed!, webURL);
  expect(delivery!.targets).toEqual([{ kind: "native", ...device("phone") }]);
  const { count } = await accountAttention(f.db, "bob");
  expect(count).toBeGreaterThan(0);
  expect(delivery!.badge).toBe(count);
  // A server without native delivery reads neither the device nor the badge.
  const webOnly = await loadPushDelivery(f.db, claimed!, webURL, { web: true, native: false });
  expect(webOnly).toBeNull();
});

test("a push reads the badge once for any number of native devices, and never for browsers alone", async () => {
  await messageBob();
  await (
    await push("bob")
  ).save(await signIn("bob", "bob-browser"), {
    endpoint: endpoint("bob"),
    keys,
  });
  const [claimed] = await claimPushes(f.db);
  const work = async () => {
    const recorded = recordQueries();
    const delivery = await loadPushDelivery(recorded.db, claimed!, webURL);
    const attention = recorded.queries.filter((query) => query.includes("GROUPING SETS"));
    return { targets: delivery!.targets.length, queries: recorded.queries.length, attention };
  };
  const browserOnly = await work();
  expect(browserOnly.attention).toHaveLength(0);
  await (await push("bob")).saveDevice(await signIn("bob", "bob-phone"), device("phone"));
  const oneDevice = await work();
  for (const name of ["tablet", "spare"])
    await (await push("bob")).saveDevice(await signIn("bob", `bob-${name}`), device(name));
  const threeDevices = await work();
  expect(threeDevices.targets).toBe(4);
  expect(threeDevices.attention).toHaveLength(1);
  expect(threeDevices.queries).toBe(oneDevice.queries);
});

test("a session keeps its newest token, a token follows its last account, and sign-out removes it", async () => {
  await f.verifyEmails();
  const bobSession = await signIn("bob");
  const aliceSession = await signIn("alice");
  const devices = () =>
    f.db
      .select({ userId: nativePushDevices.userId, token: nativePushDevices.token })
      .from(nativePushDevices);
  await (await push("bob")).saveDevice(bobSession, device("first"));
  await (await push("bob")).saveDevice(bobSession, device("rotated"));
  expect(await devices()).toEqual([{ userId: "bob", token: device("rotated").token }]);
  await (await push("alice")).saveDevice(aliceSession, device("rotated"));
  expect(await devices()).toEqual([{ userId: "alice", token: device("rotated").token }]);
  await (await push("bob")).removeDevice({ provider: "expo", token: device("rotated").token });
  expect(await devices()).toHaveLength(1);
  expect(await rejection((await push("bob")).saveDevice(aliceSession, device("x")))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.delete(session).where(eq(session.id, aliceSession));
  expect(await devices()).toEqual([]);
});

test("a device that its push service reports as unregistered is forgotten", async () => {
  await f.verifyEmails();
  await (await push("bob")).saveDevice(await signIn("bob"), device("dead"));
  await forgetNativePushDevice(f.db, "expo", device("dead").token);
  expect(await f.db.select().from(nativePushDevices)).toEqual([]);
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
  await f.verifyEmails();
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
