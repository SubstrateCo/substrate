import { RepositoryContext } from "../../core/repository-context";
import {
  connectCalendar,
  providerAttendee,
  providerEvent,
  syncCalendarEvents,
} from "../../testing/calendar";
import { testDatabase } from "../../testing/database/connection";
import { setupDatabase } from "../../testing/database/database";
import { pageStatement, recordQueries } from "../../testing/queries";
import { calendarRepository } from "./repository";
import { calendarEvents } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const range = { from: "2026-01-01T00:00:00.000Z", until: "2026-02-01T00:00:00.000Z" };

test("calendar summaries keep database result bytes bounded as detail descriptions grow", async () => {
  const { calendar } = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  });
  await syncCalendarEvents(
    f.db,
    calendar.entityId,
    Array.from({ length: 8 }, (_, index) =>
      providerEvent({
        providerEventId: `event-${index}`,
        title: `Meeting ${index}`,
        description: "x".repeat(1_000),
        icalUid: `uid-${index}`,
        location: "Room A",
        conferenceUrl: "https://meet.example.com/meeting",
        attendees: [
          providerAttendee("primary@example.com", { isSelf: true, responseStatus: "tentative" }),
          providerAttendee("guest@example.com"),
          providerAttendee("room@example.com", { isResource: true }),
        ],
      }),
    ),
  );
  async function read() {
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const summaries = await calendarRepository(ctx).events(range);
    const statement = pageStatement(recorded, "calendar_events");
    // Execute the real summary projection, before Drizzle hydration or API presentation.
    // SAFETY: Drizzle supplied these bound SQL values, as in the plan-measurement helper.
    const rows = await testDatabase.$client
      .unsafe(statement.query, statement.parameters as never[])
      .values();
    return { summaries, rows: rows.length, bytes: Buffer.byteLength(JSON.stringify(rows)) };
  }
  const short = await read();
  const description = "x".repeat(100_000);
  await f.db
    .update(calendarEvents)
    .set({ description })
    .where(eq(calendarEvents.calendarEntityId, calendar.entityId));
  const long = await read();
  console.log("calendar summary decoded database-result JSON bytes", {
    events: 8,
    descriptionCharacters: [1_000, 100_000],
    resultBytes: [short.bytes, long.bytes],
  });
  expect(short.rows).toBe(8);
  expect(long.rows).toBe(8);
  expect(long.summaries).toEqual(short.summaries);
  expect(long.bytes).toBe(short.bytes);
  expect(long.bytes).toBeLessThan(8_000);
  expect(long.summaries.map((event) => event.icalUid).sort((a, b) => a!.localeCompare(b!))).toEqual(
    Array.from({ length: 8 }, (_, index) => `uid-${index}`),
  );
  for (const event of long.summaries)
    expect(event).toMatchObject({
      calendarEntityId: calendar.entityId,
      calendarName: "Work",
      title: expect.stringContaining("Meeting "),
      startsAt: "2026-01-01T10:00:00.000Z",
      endsAt: "2026-01-01T11:00:00.000Z",
      allDay: false,
      status: "confirmed",
      kind: "default",
      location: "Room A",
      conferenceUrl: "https://meet.example.com/meeting",
      attendeeCount: 2,
      selfResponseStatus: "tentative",
    });
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const detail = await calendarRepository(ctx).event(long.summaries[0]!.entityId);
  expect(detail.description).toBe(description);
});
