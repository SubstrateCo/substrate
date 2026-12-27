import { normalizeObjectPatch, objectProjection } from "../../core/objects";
import { calendarEventObject, calendarObject, eventSummaryProjection } from "./objects";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

test("agenda projection keeps the existing keys and native title and time bindings", () => {
  const projection = eventSummaryProjection("org");
  expect(Object.keys(projection)).toEqual([
    "entityId",
    "calendarEntityId",
    "title",
    "startsAt",
    "endsAt",
    "allDay",
    "status",
    "kind",
    "location",
    "conferenceUrl",
    "icalUid",
  ]);
  const dialect = new PgDialect();
  expect(dialect.sqlToQuery(sql`${projection.title}`).sql).toBe('"event_header"."title"');
  expect(dialect.sqlToQuery(sql`${projection.startsAt}`).sql).toBe('"calendar_events"."starts_at"');
  const detail = objectProjection(calendarEventObject("org"), ["description"]);
  expect(dialect.sqlToQuery(sql`${detail.description}`).sql).toBe(
    '"calendar_events"."description"',
  );
});

test("generic calendar edits cannot bypass provider, recurrence, ownership or consent commands", () => {
  const event = calendarEventObject("org");
  expect(event.fields.calendarEntityId.reference).toEqual({
    target: { type: "entities", types: ["calendar"] },
    inverse: "calendar_event",
  });
  expect(calendarObject("org").fields.ownerActorEntityId.reference).toEqual({
    target: { type: "entities", types: ["actor"] },
    inverse: "calendar",
  });
  for (const key of [
    "title",
    "startsAt",
    "endsAt",
    "status",
    "recurringEventId",
    "calendarEntityId",
  ])
    expect(() => normalizeObjectPatch(event, { [key]: "changed" })).toThrow();
  for (const key of ["syncStatus", "ownerActorEntityId"])
    expect(() => normalizeObjectPatch(calendarObject("org"), { [key]: "changed" })).toThrow();
  expect(() => normalizeObjectPatch(event, { providerEventId: "changed" })).toThrow();
});
