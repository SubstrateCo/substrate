import type { Committed } from "@substrate/database";
import { calendarEvents, calendars } from "@substrate/database/schema";

import { connectCalendar } from "../../../../../packages/database/src/testing/calendar";
import {
  enableCalendar,
  insertCalendar,
  insertMeeting,
} from "../../../../../packages/database/src/testing/calendar-completion";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { fakeTimers } from "../../shared/test-support";
import type { CalendarProviders } from "./providers";
import { createCalendarSync } from "./sync";
import { expect, test } from "bun:test";
import { isNull } from "drizzle-orm";

const f = setupDatabase();
const minute = 60_000;

function setup({ failRecording = false } = {}) {
  const start = Date.now();
  const clock = fakeTimers(start, () => calendarSync.idle());
  const runs: number[] = [];
  const { db } = recordQueries((query) => {
    // Each run ends by reading when calendar work is next due.
    if (query.startsWith("SELECT LEAST")) runs.push(clock.timers.now() - start);
    if (
      failRecording &&
      query.startsWith('update "calendar_events" set "interactions_recorded_at"')
    )
      throw new Error("Recording failed.");
  });
  const calendarSync = createCalendarSync({
    db,
    publish: async <T>(committed: Committed<T>) => committed.result,
    // SAFETY: No calendar is due in these tests, so no provider is called.
    providers: {} as CalendarProviders,
    timers: clock.timers,
  });
  return { clock, runs, calendarSync, start };
}

test("idle calendar sync runs at start and every 5 minutes, not every minute", async () => {
  const s = setup();
  const stop = s.calendarSync.start();
  await s.clock.advance(10 * minute);
  expect(s.runs).toEqual([0, 5 * minute, 10 * minute]);
  await stop();
});

test("a requested sync runs at once, and the next sync time arms a timer before the backstop", async () => {
  const s = setup();
  const stop = s.calendarSync.start();
  await s.clock.settle();
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  await f.db.update(calendars).set({ nextSyncAt: new Date(s.start + 2 * minute) });
  s.calendarSync.trigger();
  await s.clock.settle();
  expect(s.runs).toEqual([0, 0]);
  await s.clock.advance(2 * minute);
  expect(s.runs).toEqual([0, 0, 2 * minute]);
  await stop();
});

async function insertEndedMeetings(calendar: string, count: number) {
  for (let index = 0; index < count; index++)
    await insertMeeting(f, calendar, { endsAt: new Date(Date.now() - (index + 1) * minute) });
}

test("a full batch of ended meetings runs again at once until the backlog is done", async () => {
  await enableCalendar(f);
  await insertEndedMeetings(await insertCalendar(f), 60);
  const s = setup();
  const stop = s.calendarSync.start();
  await s.clock.advance(10_000);
  expect(s.runs).toEqual([0, 1_000]);
  const open = await f.db
    .select()
    .from(calendarEvents)
    .where(isNull(calendarEvents.interactionsRecordedAt));
  expect(open).toEqual([]);
  await stop();
});

test("a full batch of meetings that cannot be recorded waits for the backstop", async () => {
  await enableCalendar(f);
  await insertEndedMeetings(await insertCalendar(f), 50);
  const s = setup({ failRecording: true });
  const stop = s.calendarSync.start();
  await s.clock.advance(10 * minute);
  // One more run shows the batch did not change; then only the backstop runs.
  expect(s.runs).toEqual([0, 1_000, 1_000 + 5 * minute]);
  await stop();
});
