import { googleCalendarScope } from "@substrate/contracts/calendar";
import { realtimeKeys } from "@substrate/contracts/realtime";

import {
  account,
  calendarEventAttendees,
  calendarEvents,
  calendars,
  entities,
  entityActivity,
  member,
  organizationApps,
} from "../../schema";
import {
  connectCalendar,
  leaseCalendar,
  linkCalendarAccount,
  providerAttendee,
  providerEvent,
  syncCalendarEvents,
} from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { receivesChange } from "../../testing/realtime";
import { rejection } from "../../testing/rejection";
import {
  claimCalendarSync,
  commitCalendarSync,
  failCalendarSync,
  resumeRelinkedCalendars,
  type CalendarSyncFailure,
} from "./sync";
import { expect, test } from "bun:test";
import { and, eq, getTableColumns, sql } from "drizzle-orm";

const f = setupDatabase();

const connectAlice = () => connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });

async function calendarRow(entityId: string) {
  const [row] = await f.db.select().from(calendars).where(eq(calendars.entityId, entityId));
  return row!;
}

async function eventRows(calendarEntityId: string) {
  return f.db
    .select({ ...getTableColumns(calendarEvents), title: entities.title })
    .from(calendarEvents)
    .innerJoin(entities, eq(entities.entityId, calendarEvents.entityId))
    .where(eq(calendarEvents.calendarEntityId, calendarEntityId))
    .orderBy(calendarEvents.providerEventId);
}

test("a claim leases one due calendar until the lease expires", async () => {
  const { calendar } = await connectAlice();
  const now = new Date(Date.now() + 1000);
  const { result: claim, hints } = await claimCalendarSync(f.db, { leaseMs: 60_000, now });
  expect(claim).toMatchObject({
    organizationId: f.orgA,
    calendarEntityId: calendar.entityId,
    ownerUserId: "alice",
    ownerActorEntityId: f.alice,
    provider: "google",
    providerCalendarId: "primary@example.com",
    syncCursor: null,
  });
  expect(hints).toEqual([
    {
      audience: realtimeKeys.entity(f.orgA, calendar.entityId),
      domain: "records",
      entityId: calendar.entityId,
      entityType: "calendar",
      location: null,
      aspects: ["detail"],
    },
  ]);
  const alice = await f.forSession("alice", f.orgA);
  const [account] = (await alice.calendar.settings()).accounts;
  expect(account!.calendars[0]).toMatchObject({ syncing: true });
  expect((await claimCalendarSync(f.db, { leaseMs: 60_000, now })).result).toBeNull();
  const later = new Date(now.getTime() + 60_001);
  const { result: reclaimed } = await claimCalendarSync(f.db, { leaseMs: 60_000, now: later });
  expect(reclaimed?.calendarEntityId).toBe(calendar.entityId);
  expect(reclaimed?.leaseToken).not.toBe(claim!.leaseToken);
});

test("a second worker can claim another calendar before the first claim commits", async () => {
  const first = await connectAlice();
  const second = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    credentialAccountId: first.credentialAccountId,
    calendar: { providerCalendarId: "second" },
  });
  const options = { now: new Date(Date.now() + 1000), leaseMs: 60_000 };
  await f.db.transaction(async (tx) => {
    const a = await claimCalendarSync(tx, options);
    const b = await f.db.transaction(async (other) => {
      await other.execute(sql`SET LOCAL lock_timeout = '1s'`);
      return claimCalendarSync(other, options);
    });
    expect(new Set([a.result?.calendarEntityId, b.result?.calendarEntityId])).toEqual(
      new Set([first.calendar.entityId, second.calendar.entityId]),
    );
  });
});

test("a claim skips paused calendars, disabled apps, and owners who left", async () => {
  const { calendar } = await connectAlice();
  const now = new Date(Date.now() + 1000);
  const claim = () => claimCalendarSync(f.db, { leaseMs: 60_000, now });

  await f.db.update(calendars).set({ syncStatus: "paused", nextSyncAt: null });
  expect((await claim()).result).toBeNull();
  await f.db.update(calendars).set({ syncStatus: "pending", nextSyncAt: new Date() });

  await setCalendarApp(false);
  expect((await claim()).result).toBeNull();
  await setCalendarApp(true);
  expect((await claim()).result?.calendarEntityId).toBe(calendar.entityId);
  await f.db.update(calendars).set({ syncLeaseToken: null, syncLeaseExpiresAt: null });

  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect((await claim()).result).toBeNull();
  expect((await calendarRow(calendar.entityId)).syncLeaseToken).toBeNull();
});

function setCalendarApp(enabled: boolean) {
  return f.db
    .update(organizationApps)
    .set({ enabled })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "calendar")),
    );
}

test.each(["unlink", "disable", "leave"])(
  "%s during a fetch prevents both sync writes",
  async (action) => {
    const { calendar, credentialAccountId } = await connectAlice();
    const claim = await leaseCalendar(f.db, calendar.entityId);
    if (action === "unlink") await f.db.delete(account).where(eq(account.id, credentialAccountId));
    else if (action === "disable") await setCalendarApp(false);
    else await f.db.delete(member).where(eq(member.id, "alice-a"));
    const before = await calendarRow(calendar.entityId);
    const saved = await commitCalendarSync(f.db, {
      claim,
      result: {
        fullSync: true,
        events: [providerEvent({ providerEventId: "late" })],
        cancelledEventIds: [],
        nextCursor: "late",
      },
    });
    const failed = await failCalendarSync(f.db, { claim, outcome: "retry", errorCode: "late" });
    for (const write of [saved, failed]) {
      expect(write.result.committed).toBe(false);
      expect(write.hints).toEqual([]);
      expect(write.outbox).toBeUndefined();
    }
    expect(await eventRows(calendar.entityId)).toEqual([]);
    expect(await calendarRow(calendar.entityId)).toEqual(before);
  },
);

test("a reset without a cursor backs off instead of repeating the full sync", async () => {
  const { calendar } = await connectAlice();
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const now = new Date();
  await failCalendarSync(f.db, { claim, now, outcome: "reset", errorCode: "gone" });
  expect(await calendarRow(calendar.entityId)).toMatchObject({
    syncStatus: "error",
    syncErrorCode: "gone",
    syncLeaseToken: null,
    nextSyncAt: new Date(+now + 15 * 60_000),
  });
});

test("replacing a calendar credential revokes the old sync and starts a full sync", async () => {
  const { calendar } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, []);
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const alice = await f.forSession("alice", f.orgA);
  const credentialAccountId = await linkCalendarAccount(f.db, "alice");
  await alice.calendar.connect({
    credentialAccountId,
    calendars: [
      {
        providerCalendarId: "primary@example.com",
        name: "Primary",
        color: null,
        timeZone: "UTC",
        isPrimary: true,
      },
    ],
  });
  const result = { fullSync: true, events: [], cancelledEventIds: [], nextCursor: "next" };
  expect((await commitCalendarSync(f.db, { claim, result })).result.committed).toBe(false);
  expect(await calendarRow(calendar.entityId)).toMatchObject({
    syncCursor: null,
    syncLeaseToken: null,
  });
  const next = await leaseCalendar(f.db, calendar.entityId);
  expect((await commitCalendarSync(f.db, { claim: next, result })).result.committed).toBe(true);
});

test("a commit with a lost lease writes nothing", async () => {
  const { calendar } = await connectAlice();
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const result = {
    fullSync: true,
    events: [providerEvent({ providerEventId: "a" })],
    cancelledEventIds: [],
    nextCursor: "next",
  };
  const wrongToken = await commitCalendarSync(f.db, {
    claim: { ...claim, leaseToken: crypto.randomUUID() },
    result,
  });
  expect(wrongToken.result.committed).toBe(false);
  expect(wrongToken.hints).toEqual([]);
  const expired = await commitCalendarSync(f.db, {
    claim,
    result,
    now: new Date(Date.now() + 120_000),
  });
  expect(expired.result.committed).toBe(false);
  expect(await eventRows(calendar.entityId)).toEqual([]);
  const row = await calendarRow(calendar.entityId);
  expect(row).toMatchObject({ syncCursor: null, syncStatus: "pending", syncGeneration: 0 });
  expect(row.syncLeaseToken).toBe(claim.leaseToken);
});

test("a commit stores events and the cursor, clears the lease, and hints only the owner", async () => {
  const { calendar } = await connectAlice();
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const now = new Date();
  const committed = await commitCalendarSync(f.db, {
    claim,
    now,
    result: {
      fullSync: true,
      events: [
        providerEvent({
          providerEventId: "a",
          attendees: [
            providerAttendee(" Jane@Customer.COM ", { displayName: "Jane" }),
            providerAttendee("jane@customer.com", { displayName: "Duplicate" }),
            providerAttendee("alice@example.com", { isSelf: true }),
          ],
        }),
      ],
      cancelledEventIds: [],
      nextCursor: "next",
    },
  });
  expect(committed.result.committed).toBe(true);
  const row = await calendarRow(calendar.entityId);
  expect(row).toMatchObject({
    syncCursor: "next",
    syncStatus: "active",
    syncGeneration: 1,
    syncLeaseToken: null,
    syncLeaseExpiresAt: null,
    syncErrorCode: null,
  });
  expect(row.nextSyncAt!.getTime()).toBe(now.getTime() + 5 * 60_000);
  const [event] = await eventRows(calendar.entityId);
  const [entity] = await f.db.select().from(entities).where(eq(entities.entityId, event!.entityId));
  expect(entity).toMatchObject({
    entityType: "calendar_event",
    accessEntityId: calendar.entityId,
    createdByActorEntityId: f.alice,
  });
  expect(
    await f.db
      .select({
        actorEntityId: entityActivity.actorEntityId,
        action: entityActivity.action,
      })
      .from(entityActivity)
      .where(eq(entityActivity.entityId, event!.entityId)),
  ).toEqual([{ actorEntityId: f.alice, action: "created" }]);
  const attendees = await f.db
    .select()
    .from(calendarEventAttendees)
    .where(eq(calendarEventAttendees.eventEntityId, event!.entityId))
    .orderBy(calendarEventAttendees.normalizedEmail);
  expect(
    attendees.map(({ email, normalizedEmail, displayName }) => [
      email,
      normalizedEmail,
      displayName,
    ]),
  ).toEqual([
    ["alice@example.com", "alice@example.com", null],
    ["Jane@Customer.COM", "jane@customer.com", "Jane"],
  ]);

  const audience = realtimeKeys.entity(f.orgA, calendar.entityId);
  expect(committed.hints).toContainEqual({
    audience,
    domain: "records",
    entityId: calendar.entityId,
    entityType: "calendar",
    location: null,
    aspects: ["detail"],
  });
  expect(await receivesChange(f.db, { userId: "alice", organizationId: f.orgA }, audience)).toBe(
    true,
  );
  expect(await receivesChange(f.db, { userId: "bob", organizationId: f.orgA }, audience)).toBe(
    false,
  );
});

test("a sync updates events in place and replaces attendees", async () => {
  const { calendar } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, [
    providerEvent({ providerEventId: "a", attendees: [providerAttendee("old@example.com")] }),
  ]);
  const [before] = await eventRows(calendar.entityId);
  await syncCalendarEvents(f.db, calendar.entityId, [
    providerEvent({
      providerEventId: "a",
      title: "Renamed",
      attendees: [providerAttendee("new@example.com")],
    }),
  ]);
  const [after] = await eventRows(calendar.entityId);
  expect(after).toMatchObject({
    entityId: before!.entityId,
    title: "Renamed",
  });
  const attendees = await f.db
    .select({ email: calendarEventAttendees.normalizedEmail })
    .from(calendarEventAttendees)
    .where(eq(calendarEventAttendees.eventEntityId, before!.entityId));
  expect(attendees).toEqual([{ email: "new@example.com" }]);
});

test("a sync rewrites only the attendees that changed", async () => {
  const { calendar } = await connectAlice();
  const sync = (attendees: ReturnType<typeof providerAttendee>[]) =>
    syncCalendarEvents(f.db, calendar.entityId, [
      providerEvent({ providerEventId: "a", attendees }),
    ]);
  // A row version changes on every write, even one that stores the same values.
  const versions = async () =>
    Object.fromEntries(
      (
        await f.db
          .select({
            email: calendarEventAttendees.normalizedEmail,
            version: sql<string>`xmin::text || ${calendarEventAttendees}.ctid::text`,
            responseStatus: calendarEventAttendees.responseStatus,
          })
          .from(calendarEventAttendees)
      ).map(({ email, version, responseStatus }) => [email, { version, responseStatus }]),
    );
  await sync([providerAttendee("kept@example.com"), providerAttendee("changed@example.com")]);
  const first = await versions();
  await sync([providerAttendee("kept@example.com"), providerAttendee("changed@example.com")]);
  expect(await versions()).toEqual(first);

  await sync([
    providerAttendee("kept@example.com"),
    providerAttendee("changed@example.com", { responseStatus: "declined" }),
    providerAttendee("added@example.com"),
  ]);
  const second = await versions();
  expect(second["kept@example.com"]).toEqual(first["kept@example.com"]);
  expect(second["changed@example.com"]!.version).not.toBe(first["changed@example.com"]!.version);
  expect(second["changed@example.com"]!.responseStatus).toBe("declined");
  expect(Object.keys(second).toSorted()).toEqual([
    "added@example.com",
    "changed@example.com",
    "kept@example.com",
  ]);

  await sync([providerAttendee("added@example.com")]);
  expect(Object.keys(await versions())).toEqual(["added@example.com"]);
});

test("a full sync cancels events it no longer sees and keeps their records", async () => {
  const { calendar } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, [
    providerEvent({ providerEventId: "a" }),
    providerEvent({ providerEventId: "b" }),
  ]);
  await syncCalendarEvents(f.db, calendar.entityId, [providerEvent({ providerEventId: "c" })]);
  const statuses = async () =>
    (await eventRows(calendar.entityId)).map((row) => [row.providerEventId, row.status]);
  expect(await statuses()).toEqual([
    ["a", "confirmed"],
    ["b", "confirmed"],
    ["c", "confirmed"],
  ]);
  const [stale] = await eventRows(calendar.entityId);
  const activity = () =>
    f.db.select().from(entityActivity).where(eq(entityActivity.entityId, stale!.entityId));
  const activityBefore = await activity();
  await syncCalendarEvents(f.db, calendar.entityId, [providerEvent({ providerEventId: "b" })], {
    fullSync: true,
  });
  expect(await statuses()).toEqual([
    ["a", "cancelled"],
    ["b", "confirmed"],
    ["c", "cancelled"],
  ]);
  const [entity] = await f.db.select().from(entities).where(eq(entities.entityId, stale!.entityId));
  expect(entity?.deletedAt).toBeNull();
  expect(await activity()).toEqual([
    ...activityBefore,
    expect.objectContaining({ action: "updated", changedFields: ["status"], changes: null }),
  ]);

  await syncCalendarEvents(f.db, calendar.entityId, [providerEvent({ providerEventId: "a" })]);
  expect((await eventRows(calendar.entityId))[0]).toMatchObject({
    entityId: stale!.entityId,
    status: "confirmed",
  });
});

test("a full sync does not rewrite events that are already cancelled", async () => {
  const { calendar } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, [providerEvent({ providerEventId: "a" })]);
  await syncCalendarEvents(f.db, calendar.entityId, [], { fullSync: true });
  const version = async () =>
    (
      await f.db
        .select({
          status: calendarEvents.status,
          generation: calendarEvents.syncGeneration,
          version: sql<string>`xmin::text`,
        })
        .from(calendarEvents)
        .where(eq(calendarEvents.calendarEntityId, calendar.entityId))
    )[0];
  const cancelled = await version();
  expect(cancelled?.status).toBe("cancelled");
  await syncCalendarEvents(f.db, calendar.entityId, [], { fullSync: true });
  await syncCalendarEvents(f.db, calendar.entityId, [], { cancelledEventIds: ["a"] });
  expect(await version()).toEqual(cancelled);
  expect((await calendarRow(calendar.entityId)).syncGeneration).toBeGreaterThan(
    cancelled!.generation,
  );
});

test("cancelled event IDs mark existing events cancelled", async () => {
  const { calendar } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, [
    providerEvent({ providerEventId: "a" }),
    providerEvent({ providerEventId: "b" }),
  ]);
  await syncCalendarEvents(f.db, calendar.entityId, [], { cancelledEventIds: ["a", "missing"] });
  expect(
    (await eventRows(calendar.entityId)).map((row) => [row.providerEventId, row.status]),
  ).toEqual([
    ["a", "cancelled"],
    ["b", "confirmed"],
  ]);
});

test("a failed sync records its outcome and releases the lease", async () => {
  const { calendar } = await connectAlice();
  const now = new Date();
  const fail = async (outcome: CalendarSyncFailure) => {
    await f.db.update(calendars).set({ syncCursor: "cursor", syncStatus: "active" });
    const claim = await leaseCalendar(f.db, calendar.entityId);
    const { result } = await failCalendarSync(f.db, { claim, outcome, errorCode: "http_500", now });
    expect(result.committed).toBe(true);
    return calendarRow(calendar.entityId);
  };

  const retry = await fail("retry");
  expect(retry).toMatchObject({
    syncStatus: "error",
    syncErrorCode: "http_500",
    syncCursor: "cursor",
  });
  expect(retry.nextSyncAt!.getTime()).toBe(now.getTime() + 15 * 60_000);
  expect(retry.syncLeaseToken).toBeNull();

  const reauth = await fail("reauth_required");
  expect(reauth).toMatchObject({
    syncStatus: "reauth_required",
    syncErrorCode: "http_500",
    nextSyncAt: null,
    syncLeaseToken: null,
  });

  const reset = await fail("reset");
  expect(reset).toMatchObject({
    syncStatus: "pending",
    syncCursor: null,
    syncErrorCode: null,
    nextSyncAt: now,
  });
  expect(reset.syncLeaseToken).toBeNull();

  const claim = await leaseCalendar(f.db, calendar.entityId);
  const lost = await failCalendarSync(f.db, {
    claim: { ...claim, leaseToken: crypto.randomUUID() },
    outcome: "retry",
    errorCode: "lost",
  });
  expect(lost.result.committed).toBe(false);
  expect((await calendarRow(calendar.entityId)).syncErrorCode).toBeNull();
});

test("linking the account again with calendar access resumes its stopped calendars", async () => {
  const { calendar, credentialAccountId } = await connectAlice();
  const { calendar: paused } = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    credentialAccountId,
    calendar: { providerCalendarId: "team@example.com", name: "Team", isPrimary: false },
  });
  const { calendar: removed } = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    credentialAccountId,
    calendar: { providerCalendarId: "removed@example.com", name: "Removed", isPrimary: false },
  });
  const alice = await f.forSession("alice");
  await alice.calendar.disconnect({ calendarEntityId: removed.entityId });
  await f.db
    .update(calendars)
    .set({ syncStatus: "reauth_required", syncErrorCode: "reauth_required", nextSyncAt: null })
    .where(eq(calendars.entityId, calendar.entityId));
  await f.db
    .update(calendars)
    .set({ syncStatus: "paused", nextSyncAt: null })
    .where(eq(calendars.entityId, paused.entityId));
  const now = new Date();

  await f.db
    .update(account)
    .set({ scope: "openid,email" })
    .where(eq(account.id, credentialAccountId));
  const withoutAccess = await resumeRelinkedCalendars(f.db, { credentialAccountId, now });
  expect(withoutAccess).toMatchObject({ result: { resumed: 0 }, hints: [] });
  expect((await calendarRow(calendar.entityId)).syncStatus).toBe("reauth_required");

  await f.db
    .update(account)
    .set({ scope: `openid,email,${googleCalendarScope}` })
    .where(eq(account.id, credentialAccountId));
  const { result, hints } = await resumeRelinkedCalendars(f.db, { credentialAccountId, now });
  expect(result).toEqual({ resumed: 1 });
  expect(hints.map((hint) => "entityId" in hint && hint.entityId)).toEqual([calendar.entityId]);
  expect(await calendarRow(calendar.entityId)).toMatchObject({
    syncStatus: "pending",
    syncErrorCode: null,
    syncCursor: null,
    nextSyncAt: now,
  });
  expect((await calendarRow(paused.entityId)).syncStatus).toBe("paused");
  expect(await calendarRow(removed.entityId)).toMatchObject({
    syncStatus: "disconnected",
    nextSyncAt: null,
  });
  expect(
    (await alice.calendar.settings()).accounts[0]!.calendars.map((c) => c.entityId),
  ).not.toContain(removed.entityId);
  const { result: claim } = await claimCalendarSync(f.db, {
    leaseMs: 60_000,
    now: new Date(now.getTime() + 1000),
  });
  expect(claim?.calendarEntityId).toBe(calendar.entityId);
});

test("unlinking the account of a connected calendar keeps it and its events, disconnected", async () => {
  const { calendar, credentialAccountId } = await connectAlice();
  await syncCalendarEvents(f.db, calendar.entityId, [providerEvent({ providerEventId: "a" })]);
  await f.db.delete(account).where(eq(account.id, credentialAccountId));

  expect(await calendarRow(calendar.entityId)).toMatchObject({
    credentialAccountId: null,
    syncStatus: "active",
  });
  expect(await eventRows(calendar.entityId)).toHaveLength(1);
  const alice = await f.forSession("alice");
  const settings = await alice.calendar.settings();
  expect(settings.accounts).toEqual([]);
  expect(settings.detachedCalendars).toMatchObject([
    { entityId: calendar.entityId, credentialAccountId: null, syncStatus: "disconnected" },
  ]);
  const { result: claim } = await claimCalendarSync(f.db, {
    leaseMs: 60_000,
    now: new Date(Date.now() + 10 * 60_000),
  });
  expect(claim).toBeNull();

  const relinked = await linkCalendarAccount(f.db, "alice");
  const {
    result: [reattached],
  } = await alice.calendar.connect({
    credentialAccountId: relinked,
    calendars: [
      {
        providerCalendarId: "primary@example.com",
        name: "Work",
        color: null,
        timeZone: "UTC",
        isPrimary: true,
      },
    ],
  });
  expect(reattached).toMatchObject({
    entityId: calendar.entityId,
    credentialAccountId: relinked,
    syncStatus: "pending",
  });
  expect((await calendarRow(calendar.entityId)).syncCursor).toBeNull();
});

test("an event cannot reference a calendar in another organization", async () => {
  const { calendar } = await connectAlice();
  const entityId = crypto.randomUUID();
  await f.db.insert(entities).values({
    entityId,
    organizationId: f.orgB,
    entityType: "calendar_event",
    accessEntityId: entityId,
  });
  const error = await rejection(
    f.db.insert(calendarEvents).values({
      entityId,
      organizationId: f.orgB,
      entityType: "calendar_event",
      calendarEntityId: calendar.entityId,
      providerEventId: "a",
      kind: "default",
      status: "confirmed",
      startsAt: new Date(),
      endsAt: new Date(),
      syncGeneration: 0,
    }),
  );
  expect(error).toMatchObject({ cause: { code: "23503" } });
  expect(
    await f.db.select().from(calendarEvents).where(eq(calendarEvents.organizationId, f.orgB)),
  ).toEqual([]);
});
