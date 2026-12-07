import { collapseSharedMeetings, visibleCalendarEvents } from "./shared-meetings.ts";
import { calendarEvent } from "./test-support.ts";
import { expect, test } from "bun:test";

const copy = (calendarEntityId: string, overrides: Partial<Parameters<typeof calendarEvent>[0]>) =>
  calendarEvent({
    calendarEntityId,
    startsAt: "2026-11-22T10:00:00.000Z",
    endsAt: "2026-11-22T11:00:00.000Z",
    icalUid: "kickoff@example.com",
    ...overrides,
  });

test("copies of one invite on several calendars show once, preferring the primary calendar", () => {
  const shared = copy("teammate", {});
  const own = copy("mine", {});
  const other = copy("mine", { icalUid: "review@example.com" });
  expect(collapseSharedMeetings([shared, other, own], new Set(["mine"]))).toEqual([own, other]);
  expect(collapseSharedMeetings([shared, own])).toEqual([shared]);
});

test("instances of a recurring meeting and events without a UID stay separate", () => {
  const monday = copy("mine", {});
  const tuesday = copy("mine", { startsAt: "2026-11-23T10:00:00.000Z" });
  const local = copy("mine", { icalUid: null });
  const alsoLocal = copy("teammate", { icalUid: null });
  expect(collapseSharedMeetings([monday, tuesday, local, alsoLocal])).toEqual([
    monday,
    tuesday,
    local,
    alsoLocal,
  ]);
});

test("hiding the calendar of the copy that would win still shows the meeting once", () => {
  const shared = copy("teammate", {});
  const own = copy("mine", {});
  const groups = [
    {
      calendars: [
        { entityId: "mine", isPrimary: true },
        { entityId: "teammate", isPrimary: false },
      ],
    },
  ];
  expect(visibleCalendarEvents([shared, own], new Set(), groups)).toEqual([own]);
  expect(visibleCalendarEvents([shared, own], new Set(["mine"]), groups)).toEqual([shared]);
  expect(visibleCalendarEvents([shared, own], new Set(["mine", "teammate"]), groups)).toEqual([]);
});
