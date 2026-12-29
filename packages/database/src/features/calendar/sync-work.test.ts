import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import { calendarEventAttendees, calendarEvents, calendars } from "../../schema";
import { connectCalendar, providerAttendee, providerEvent } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { claimCalendarSync, commitCalendarSync, failCalendarSync } from "./sync";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const minute = 60_000;

/** One worker run at `now`: a claim, then a commit of `result`. */
async function run(now: Date, result: Partial<ProviderSyncResult> = {}) {
  const claimed = await claimCalendarSync(f.db, { leaseMs: minute, now });
  const claim = claimed.result!;
  const committed = await commitCalendarSync(f.db, {
    claim,
    now,
    result: { fullSync: false, events: [], cancelledEventIds: [], nextCursor: "next", ...result },
  });
  expect(committed.result.committed).toBe(true);
  const hints = [...claimed.hints, ...committed.hints].filter(
    (hint) => "entityType" in hint && hint.entityType === "calendar",
  );
  return { scheduled: claim.scheduled, hints };
}

async function eventVersion() {
  const [row] = await f.db.execute<{ version: string }>(
    sql`SELECT xmin::text AS version FROM ${calendarEvents}`,
  );
  return row!.version;
}

test("a scheduled sync that changes nothing writes no event and refreshes no view", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const meeting = providerEvent({ providerEventId: "standup", title: "Standup" });
  const start = new Date(Date.now() + minute);
  const first = await run(start, { fullSync: true, events: [meeting] });
  expect([first.scheduled, first.hints.length]).toEqual([false, 2]);
  const version = await eventVersion();

  const due = new Date(start.getTime() + 5 * minute);
  expect(await run(due, { events: [meeting] })).toEqual({ scheduled: true, hints: [] });
  expect(await eventVersion()).toBe(version);
  const [row] = await f.db
    .select()
    .from(calendars)
    .where(eq(calendars.entityId, calendar.entityId));
  expect(row).toMatchObject({ lastSyncedAt: due, syncStatus: "active" });

  const later = new Date(due.getTime() + 5 * minute);
  const renamed = { ...meeting, location: "Room 2" };
  expect((await run(later, { events: [renamed] })).hints).toHaveLength(1);
  expect(await eventVersion()).not.toBe(version);

  await (await f.forSession("alice")).calendar.syncNow({ calendarEntityId: calendar.entityId });
  const asked = await run(new Date(later.getTime() + minute));
  expect(asked.scheduled).toBe(false);
  expect(asked.hints).toHaveLength(2);
});

test("501 new events add no attendee cleanup statements to one existing event", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const existing = providerEvent({
    providerEventId: "existing",
    attendees: [providerAttendee("stale@example.com"), providerAttendee("keep@example.com")],
  });
  const start = new Date(Date.now() + minute);
  await run(start, { fullSync: true, events: [existing] });
  const now = new Date(+start + 5 * minute);
  const { result: claim } = await claimCalendarSync(f.db, { leaseMs: minute, now });
  const events = Array.from({ length: 501 }, (_, i) =>
    providerEvent({
      providerEventId: `new-${i}`,
      attendees: [providerAttendee(`${i}@example.com`)],
    }),
  );
  events.push({ ...existing, attendees: [providerAttendee("keep@example.com")] });
  const { db, queries } = recordQueries();
  const saved = await commitCalendarSync(db, {
    claim: claim!,
    now,
    result: { fullSync: false, events, cancelledEventIds: [], nextCursor: "updated" },
  });
  expect(saved.result.committed).toBe(true);
  const rows = await f.db
    .select({ email: calendarEventAttendees.email })
    .from(calendarEventAttendees);
  expect(rows.map((row) => row.email).sort()).toEqual(
    events.map((e) => e.attendees[0]!.email).sort(),
  );
  expect(queries.filter((q) => /delete from "calendar_event_attendees"/i.test(q))).toHaveLength(1);
});

test("a sync with one changed event writes only that event's rows", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const meetings = ["a", "b", "c"].map((id) =>
    providerEvent({ providerEventId: id, title: `Meeting ${id}` }),
  );
  const start = new Date(Date.now() + minute);
  await run(start, { fullSync: true, events: meetings });
  const versions = async () =>
    Object.fromEntries(
      (
        await f.db.execute<{ id: string; event: string; entity: string }>(sql`
          SELECT ce.provider_event_id AS id, ce.xmin::text AS event, e.xmin::text AS entity
          FROM ${calendarEvents} ce
          JOIN entities e ON e.organization_id = ce.organization_id AND e.entity_id = ce.entity_id`)
      ).map((row) => [row.id, [row.event, row.entity]]),
    );
  const before = await versions();

  const changed = [
    { ...meetings[0]!, title: "Renamed" },
    { ...meetings[1]!, location: "Room 2" },
    meetings[2]!,
  ];
  expect(
    (await run(new Date(start.getTime() + 5 * minute), { events: changed })).hints,
  ).toHaveLength(1);
  const after = await versions();
  expect(after.a![1]).not.toBe(before.a![1]);
  expect(after.a![0]).toBe(before.a![0]);
  expect(after.b![0]).not.toBe(before.b![0]);
  expect(after.b![1]).toBe(before.b![1]);
  expect(after.c).toEqual(before.c!);
});

test.each(["title", "attendee", "cancellation"] as const)(
  "a scheduled sync refreshes the calendar for a %s-only change",
  async (change) => {
    const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const meeting = providerEvent({ providerEventId: "standup" });
    const start = new Date(Date.now() + minute);
    await run(start, { fullSync: true, events: [meeting] });
    const due = new Date(start.getTime() + 5 * minute);
    const result =
      change === "cancellation"
        ? { cancelledEventIds: [meeting.providerEventId] }
        : {
            events: [
              {
                ...meeting,
                ...(change === "title"
                  ? { title: "Renamed" }
                  : { attendees: [providerAttendee("new@example.com")] }),
              },
            ],
          };
    const synced = await run(due, result);
    expect(synced.scheduled).toBe(true);
    expect(synced.hints).toEqual([
      expect.objectContaining({ entityId: calendar.entityId, aspects: ["detail"] }),
    ]);
  },
);

test.each(["empty", "unchanged"] as const)(
  "a scheduled full sync refreshes an %s calendar and advances its generation",
  async (kind) => {
    const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const events = kind === "empty" ? [] : [providerEvent({ providerEventId: "standup" })];
    const start = new Date(Date.now() + minute);
    await run(start, { fullSync: true, events });
    const version = kind === "unchanged" ? await eventVersion() : null;
    const synced = await run(new Date(start.getTime() + 5 * minute), {
      fullSync: true,
      events,
    });
    expect(synced.scheduled).toBe(true);
    expect(synced.hints).toEqual([
      expect.objectContaining({ entityId: calendar.entityId, aspects: ["detail"] }),
    ]);
    const [row] = await f.db
      .select({ generation: calendars.syncGeneration })
      .from(calendars)
      .where(eq(calendars.entityId, calendar.entityId));
    expect(row?.generation).toBe(2);
    expect(
      await f.db
        .select({ generation: calendarEvents.syncGeneration })
        .from(calendarEvents)
        .where(eq(calendarEvents.calendarEntityId, calendar.entityId)),
    ).toEqual(events.map(() => ({ generation: 2 })));
    if (version !== null) expect(await eventVersion()).not.toBe(version);
  },
);

test.each(["backfill", "resume", "retry"] as const)(
  "a %s refreshes open views even when no events change",
  async (reason) => {
    const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const start = new Date(Date.now() + minute);
    await run(start, { fullSync: true });
    const alice = await f.forSession("alice");
    if (reason === "backfill") {
      await alice.calendar.backfill({ calendarEntityId: calendar.entityId });
    } else if (reason === "resume") {
      await alice.calendar.update({ calendarEntityId: calendar.entityId, paused: true });
      await alice.calendar.update({ calendarEntityId: calendar.entityId, paused: false });
    } else {
      const now = new Date(start.getTime() + 5 * minute);
      const { result: claim } = await claimCalendarSync(f.db, { leaseMs: minute, now });
      const failed = await failCalendarSync(f.db, {
        claim: claim!,
        outcome: "retry",
        errorCode: "http_500",
        now,
      });
      expect(failed.result.committed).toBe(true);
    }
    const synced = await run(new Date(start.getTime() + 30 * minute));
    expect(synced.scheduled).toBe(false);
    expect(synced.hints).toEqual([
      expect.objectContaining({ entityId: calendar.entityId, aspects: ["detail"] }),
      expect.objectContaining({ entityId: calendar.entityId, aspects: ["detail"] }),
    ]);
  },
);
