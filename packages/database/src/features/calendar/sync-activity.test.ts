import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import { normalizeObjectPatch } from "../../core/objects";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { connectCalendar, providerAttendee, providerEvent } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { calendarEventObject } from "./objects";
import { calendarEvents } from "./schema";
import { claimCalendarSync, commitCalendarSync } from "./sync";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const minute = 60_000;

async function sync(now: Date, result: Partial<ProviderSyncResult>) {
  const { result: claim } = await claimCalendarSync(f.db, { leaseMs: minute, now });
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    commitCalendarSync(recorded.db, {
      claim: claim!,
      now,
      result: { fullSync: false, events: [], cancelledEventIds: [], nextCursor: "next", ...result },
    }),
  );
  expect(measured.result.result.committed).toBe(true);
  return { ...measured, queries: recorded.queries };
}

const updates = () =>
  f.db.select().from(entityActivity).where(eq(entityActivity.action, "updated"));

test("calendar sync audits precise native edits in one batch without copying provider content", async () => {
  const x = await subscriptionFixture(f);
  const ordinary = await x.subscribe({
    scope: "type",
    recordTypes: ["calendar_event"],
    groups: ["content"],
    instructions: "Existing calendar event watch.",
  });
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const start = new Date(Date.now() + minute);
  const events = ["a", "b", "c"].map((id) =>
    providerEvent({ providerEventId: id, title: `Private title ${id}` }),
  );
  await sync(start, { fullSync: true, events });
  await sync(new Date(start.getTime() + 5 * minute), { events });
  expect(await updates()).toEqual([]);

  const result = await sync(new Date(start.getTime() + 10 * minute), {
    events: [
      { ...events[0]!, title: "Changed private title" },
      { ...events[1]!, location: "Private location", description: "Private notes" },
      events[2]!,
    ],
  });
  const activity = await updates();
  expect(
    activity
      .map((row) => row.changedFields)
      .sort((left, right) => left.join().localeCompare(right.join())),
  ).toEqual([["description", "location"], ["title"]]);
  expect(activity.every((row) => row.changes === null)).toBe(true);
  expect(JSON.stringify(activity)).not.toContain("Private");
  expect(
    result.queries.filter((query) => query.startsWith('insert into "entity_activity"')),
  ).toHaveLength(1);
  expect((await x.reload(ordinary)).eventsMatched).toBe(0);
  expect(await x.items()).toEqual([]);
  expect(result.result.hints.filter((hint) => "entityType" in hint)).toEqual([
    expect.objectContaining({ entityType: "calendar", aspects: ["detail"] }),
  ]);
});

test.each(["explicit", "omitted"] as const)(
  "a %s cancellation emits one status-only event and repeated sync emits none",
  async (kind) => {
    await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const start = new Date(Date.now() + minute);
    const event = providerEvent({ providerEventId: "meeting" });
    await sync(start, { fullSync: true, events: [event] });
    const result =
      kind === "explicit" ? { cancelledEventIds: [event.providerEventId] } : { fullSync: true };
    await sync(new Date(start.getTime() + 5 * minute), result);
    expect(await updates()).toEqual([
      expect.objectContaining({ changedFields: ["status"], changes: null }),
    ]);
    await sync(new Date(start.getTime() + 10 * minute), result);
    expect(await updates()).toHaveLength(1);
  },
);

test("provider metadata and attendee-only sync changes do not invent native object field edits", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const start = new Date(Date.now() + minute);
  const event = providerEvent({ providerEventId: "meeting" });
  await sync(start, { fullSync: true, events: [event] });
  await sync(new Date(start.getTime() + 5 * minute), {
    fullSync: true,
    events: [
      {
        ...event,
        providerUpdatedAt: new Date().toISOString(),
        attendees: [providerAttendee("private@example.com")],
      },
    ],
  });
  expect(await updates()).toEqual([]);
});

test("protected calendar title, time and status edits reach an explicit changed-field watch only", async () => {
  const x = await subscriptionFixture(f);
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const start = new Date(Date.now() + minute);
  const event = providerEvent({ providerEventId: "meeting" });
  await sync(start, { fullSync: true, events: [event] });
  const [row] = await f.db.select().from(calendarEvents);
  const ordinary = await x.subscribe({
    scope: "record",
    recordId: row!.entityId,
    groups: ["content"],
    instructions: "Existing event watch.",
  });
  const bound = await x.subscribe({
    scope: "type",
    recordTypes: ["calendar_event"],
    groups: ["content"],
    instructions: "Watch native calendar changes.",
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const fields = [
    { id: "title", type: "text" as const },
    { id: "startsAt", type: "datetime" as const },
    { id: "endsAt", type: "datetime" as const },
    { id: "status", type: "select" as const },
  ];
  await bindObjectFields(ctx, bound.id, {
    definitionId: "calendar_event",
    expectedRevision: 0,
    fields,
    conditions: [],
  });
  const renamed = { ...event, title: "Private renamed event" };
  await sync(new Date(start.getTime() + 5 * minute), { events: [renamed] });
  expect((await x.reload(bound)).eventsMatched).toBe(1);
  const moved = {
    ...renamed,
    startsAt: "2026-01-01T12:00:00.000Z",
    endsAt: "2026-01-01T13:00:00.000Z",
  };
  await sync(new Date(start.getTime() + 10 * minute), { events: [moved] });
  expect((await x.reload(bound)).eventsMatched).toBe(2);
  await sync(new Date(start.getTime() + 15 * minute), {
    cancelledEventIds: [event.providerEventId],
  });
  expect((await x.reload(bound)).eventsMatched).toBe(3);
  expect((await x.reload(ordinary)).eventsMatched).toBe(0);
  expect(JSON.stringify(await x.items())).not.toContain(renamed.title);
  expect((await updates()).every((activity) => activity.changes === null)).toBe(true);
  for (const field of fields)
    expect(() =>
      normalizeObjectPatch(calendarEventObject(f.orgA), { [field.id]: "changed" }),
    ).toThrow();
  expect(
    await rejection(
      bindObjectFields(ctx, bound.id, {
        definitionId: "calendar_event",
        expectedRevision: 1,
        fields,
        conditions: [{ fieldId: "status", operator: "equals", value: "cancelled" }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});
