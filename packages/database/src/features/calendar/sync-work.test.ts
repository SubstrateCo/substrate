import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import { calendarEvents, calendars } from "../../schema";
import { connectCalendar, providerEvent } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { claimCalendarSync, commitCalendarSync } from "./sync";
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
  // Hints that make open views of the calendar read it again.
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
  // The first sync is not on the schedule, so open views show it run and end.
  const first = await run(start, { fullSync: true, events: [meeting] });
  expect([first.scheduled, first.hints.length]).toEqual([false, 2]);
  const version = await eventVersion();

  // Five minutes later the provider sends the same meeting again.
  const due = new Date(start.getTime() + 5 * minute);
  expect(await run(due, { events: [meeting] })).toEqual({ scheduled: true, hints: [] });
  expect(await eventVersion()).toBe(version);
  const [row] = await f.db
    .select()
    .from(calendars)
    .where(eq(calendars.entityId, calendar.entityId));
  expect(row).toMatchObject({ lastSyncedAt: due, syncStatus: "active" });

  // A changed meeting writes its row and refreshes open views.
  const later = new Date(due.getTime() + 5 * minute);
  const renamed = { ...meeting, location: "Room 2" };
  expect((await run(later, { events: [renamed] })).hints).toHaveLength(1);
  expect(await eventVersion()).not.toBe(version);

  // A sync someone asks for shows that it runs and that it ended, even when nothing changed.
  await (await f.forSession("alice")).calendar.syncNow({ calendarEntityId: calendar.entityId });
  const asked = await run(new Date(later.getTime() + minute));
  expect(asked.scheduled).toBe(false);
  expect(asked.hints).toHaveLength(2);
});

test("a sync with one changed event writes only that event's rows", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const meetings = ["a", "b", "c"].map((id) =>
    providerEvent({ providerEventId: id, title: `Meeting ${id}` }),
  );
  const start = new Date(Date.now() + minute);
  await run(start, { fullSync: true, events: meetings });
  // Row versions of each event and its entity title, by provider event id.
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

  // The provider renames one meeting and moves another; it sends all three.
  const changed = [
    { ...meetings[0]!, title: "Renamed" },
    { ...meetings[1]!, location: "Room 2" },
    meetings[2]!,
  ];
  expect(
    (await run(new Date(start.getTime() + 5 * minute), { events: changed })).hints,
  ).toHaveLength(1);
  const after = await versions();
  // Only the renamed entity title and the moved event row are written.
  expect(after.a![1]).not.toBe(before.a![1]);
  expect(after.a![0]).toBe(before.a![0]);
  expect(after.b![0]).not.toBe(before.b![0]);
  expect(after.b![1]).toBe(before.b![1]);
  expect(after.c).toEqual(before.c!);
});
