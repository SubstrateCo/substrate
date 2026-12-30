import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { createRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingParticipants } from "../../messaging/schema";
import { notifications } from "../schema";
import { createFeedService } from "../service";
import { initializeNotificationPreviews } from "./preferences";
import { notificationPreferences } from "./preferences.schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const account = async (userId: string) =>
  (await createRepositories(f.db).forOwnerSession({ userId })).notifications;
const feed = (userId: string) => createFeedService(f.db, { userId, organizationId: f.orgA });
const hour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

test("PostgreSQL accepts absent and complete schedules but rejects all partial combinations", async () => {
  const write = (mask: number) =>
    f.db.insert(notificationPreferences).values({
      userId: "alice",
      scheduleDays: mask & 1 ? 1 : null,
      scheduleStart: mask & 2 ? 480 : null,
      scheduleEnd: mask & 4 ? 960 : null,
      scheduleTimeZone: mask & 8 ? "UTC" : null,
    });
  for (let mask = 1; mask < 15; mask++) {
    expect(await rejection(write(mask))).toMatchObject({
      cause: { code: "23514", constraint_name: "notification_schedule_check" },
    });
  }
  await write(0);
  await f.db.delete(notificationPreferences).where(eq(notificationPreferences.userId, "alice"));
  await write(15);
});

test("signup enables full previews only for the new account and preserves saved choices", async () => {
  const settings = await account("bob");
  await initializeNotificationPreviews(f.db, "bob");
  expect((await settings.get()).preview).toBe("full");
  expect((await (await account("alice")).get()).preview).toBe("hidden");
  await settings.update({ preview: "sender" });
  await initializeNotificationPreviews(f.db, "bob");
  expect((await settings.get()).preview).toBe("sender");
});

test("account settings start at the defaults, keep unchanged fields and reach every device", async () => {
  const settings = await account("bob");
  expect(await settings.get()).toEqual({
    alertsEnabled: true,
    pausedUntil: null,
    schedule: null,
    preview: "hidden",
    sound: true,
    flash: "idle",
    timeZone: null,
  });
  const schedule = { days: [1, 2, 3, 4, 5], start: 540, end: 1020, timeZone: "Europe/Berlin" };
  const { result: saved, statements } = await measureDatabaseWork(() =>
    settings.update({ schedule, sound: false }),
  );
  expect(saved.result).toMatchObject({ schedule, sound: false, preview: "hidden" });
  expect(saved.hints).toEqual([
    { audience: realtimeKeys.user("bob"), domain: "notification-preferences" },
  ]);
  expect(statements).toBeLessThanOrEqual(5);
  expect((await settings.update({ preview: "sender" })).result).toMatchObject({
    schedule,
    sound: false,
    preview: "sender",
  });
  expect((await settings.update({ schedule: null })).result.schedule).toBeNull();
  expect((await (await account("alice")).get()).sound).toBe(true);
});

test("the account time zone keeps the schedule and accepts only zones the database knows", async () => {
  const settings = await account("bob");
  const schedule = { days: [1], start: 540, end: 1020, timeZone: "Europe/Berlin" };
  await settings.update({ schedule });
  expect((await settings.update({ timeZone: "Asia/Tokyo" })).result).toMatchObject({
    schedule,
    timeZone: "Asia/Tokyo",
  });
  expect(await rejection(settings.update({ timeZone: "Mars/Olympus" }))).toBeInstanceOf(
    ValidationError,
  );
  expect((await settings.update({ timeZone: null })).result.timeZone).toBeNull();
  expect((await settings.get()).schedule).toEqual(schedule);
});

test("an empty preference update works before a row exists and preserves saved settings afterward", async () => {
  const settings = await account("bob");
  const defaults = await settings.get();
  expect((await settings.update({})).result).toEqual(defaults);
  const saved = await settings.update({
    preview: "sender",
    sound: false,
    timeZone: "Asia/Tokyo",
    schedule: { days: [1], start: 540, end: 1020, timeZone: "Europe/Berlin" },
  });
  expect((await settings.update({})).result).toEqual(saved.result);
  expect(await settings.get()).toEqual(saved.result);
});

test("workspace settings belong to one membership", async () => {
  const bob = await f.forSession("bob");
  expect(await bob.notificationPreferences.workspace()).toEqual({
    organizationId: f.orgA,
    channels: "mentions",
    mutedUntil: null,
    assignments: true,
  });
  const mutedUntil = hour();
  const { result: saved, statements } = await measureDatabaseWork(() =>
    bob.notificationPreferences.updateWorkspace({ channels: "all", mutedUntil }),
  );
  expect(saved.result).toMatchObject({ channels: "all", assignments: true });
  expect(Date.parse(saved.result.mutedUntil!)).toBe(Date.parse(mutedUntil));
  expect(statements).toBeLessThanOrEqual(5);
  expect((await (await f.forSession("alice")).notificationPreferences.workspace()).channels).toBe(
    "mentions",
  );
});

test("conversation settings require the actor's own live membership", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const channel = await alice.createConversation({ kind: "channel", name: "Ops", private: false });
  const bob = await f.forSession("bob");
  expect(await bob.notificationPreferences.conversation(dm.id)).toEqual({
    level: null,
    mutedUntil: null,
  });
  const { result: saved, statements } = await measureDatabaseWork(() =>
    bob.notificationPreferences.updateConversation(dm.id, { level: "mentions" }),
  );
  expect(saved.result).toEqual({ level: "mentions", mutedUntil: null });
  expect(statements).toBeLessThanOrEqual(5);
  expect(
    await rejection(bob.notificationPreferences.updateConversation(channel.id, { level: "all" })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, dm.id),
        eq(messagingParticipants.actorEntityId, f.bob),
      ),
    );
  expect(await rejection(bob.notificationPreferences.conversation(dm.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("the feed keeps every notice and marks which ones may alert now", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await alice.sendMessage(dm.id, "hello");
  const alertOf = async () => (await feed("bob").list()).map((item) => item.alert);
  expect(await alertOf()).toEqual([true]);
  const bob = await f.forSession("bob");
  await bob.notificationPreferences.updateConversation(dm.id, { level: "mentions" });
  expect(await alertOf()).toEqual([false]);
  await bob.notificationPreferences.updateConversation(dm.id, { level: null });
  await (await account("bob")).update({ pausedUntil: hour() });
  expect(await alertOf()).toEqual([false]);
  await (await account("bob")).update({ pausedUntil: null });
  await bob.notificationPreferences.updateWorkspace({ mutedUntil: hour() });
  expect(await alertOf()).toEqual([false]);
});

test("channel members get every top-level post only when they choose all", async () => {
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Ops", private: false });
  await f.messaging("bob").joinConversation(channel.id);
  const noticesFor = async (messageId: string) =>
    (await f.db.select().from(notifications).where(eq(notifications.messageId, messageId))).map(
      (row) => `${row.recipientActorEntityId}:${row.kind}`,
    );
  expect(await noticesFor((await alice.sendMessage(channel.id, "default")).id)).toEqual([]);
  const bob = await f.forSession("bob");
  await bob.notificationPreferences.updateWorkspace({ channels: "all" });
  const followed = await alice.sendMessage(channel.id, "workspace level");
  expect(await noticesFor(followed.id)).toEqual([`${f.bob}:message`]);
  expect((await feed("bob").list())[0]).toMatchObject({ messageId: followed.id, alert: true });
  await bob.notificationPreferences.updateConversation(channel.id, { level: "mentions" });
  expect(await noticesFor((await alice.sendMessage(channel.id, "override")).id)).toEqual([]);
  await bob.notificationPreferences.updateConversation(channel.id, { level: "all" });
  const root = await alice.sendMessage(channel.id, "root");
  expect(await noticesFor(root.id)).toEqual([`${f.bob}:message`]);
  const reply = await alice.sendMessage(channel.id, "reply", root.id);
  expect(await noticesFor(reply.id)).toEqual([]);
});
